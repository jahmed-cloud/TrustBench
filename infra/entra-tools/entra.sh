#!/usr/bin/env bash
# TrustBench - creates, inspects and removes the Entra ID objects the labs use.
# Runs inside the official azure-cli image (az + jq):
#
#   docker compose --profile tools run --rm entra-tools bootstrap   # create apps, write /bootstrap/entra.json
#   docker compose --profile tools run --rm entra-tools status      # list what exists
#   docker compose --profile tools run --rm entra-tools teardown    # delete everything tagged "trustbench" (asks first)
#
# Everything created is tagged "trustbench", so teardown only ever touches lab objects.
set -euo pipefail

CMD="${1:-help}"
BASE="${PUBLIC_BASE_URL:-https://localhost:8443}"
OUT="/bootstrap/entra.json"
TAG="trustbench"
GRAPH="https://graph.microsoft.com/v1.0"
GRAPH_APP="00000003-0000-0000-c000-000000000000"
SAML_TEMPLATE="8adf8e6e-67b2-4cf2-a259-e3dc5476c621" # "Non-gallery application" template
SAML_ENTITY_ID="urn:trustbench:sp:entra-saml"

say() { printf '\n\033[1;34m==>\033[0m %s\n' "$*"; }
info() { printf '    %s\n' "$*"; }
warn() { printf '\033[1;33m[warn]\033[0m %s\n' "$*" >&2; }
die() { printf '\033[1;31m[error]\033[0m %s\n' "$*" >&2; exit 1; }
uuid() { cat /proc/sys/kernel/random/uuid; }
in_two_years() { date -u -d "@$(($(date +%s) + 63072000))" +%Y-%m-%dT%H:%M:%SZ; }

# graph METHOD PATH [JSON]  - Microsoft Graph call through az rest (uses the az login token)
graph() {
  local method=$1 path=$2 body=${3:-}
  if [[ -n $body ]]; then
    az rest --method "$method" --url "$GRAPH$path" --headers "Content-Type=application/json" --body "$body" --only-show-errors
  else
    az rest --method "$method" --url "$GRAPH$path" --only-show-errors
  fi
}

# Directory writes take a few seconds to replicate; retry calls that depend on a just-created object.
retry() {
  local n=0
  until "$@"; do
    n=$((n + 1))
    [[ $n -ge 10 ]] && return 1
    sleep 6
  done
}

login() {
  command -v jq >/dev/null || die "jq is required (it is included in the azure-cli image)."
  if ! az account show --only-show-errors >/dev/null 2>&1; then
    say "Sign in to Entra ID with a device code"
    info "Use an account that can create app registrations (e.g. Application Administrator)."
    info "Granting admin consent needs Privileged Role Administrator or Global Administrator;"
    info "without it the script still works and tells you which consents to grant in the portal."
    az login --use-device-code --allow-no-subscriptions --only-show-errors >/dev/null
  fi
  TENANT=$(az account show --query tenantId -o tsv)
  ME=$(az ad signed-in-user show --query id -o tsv --only-show-errors)
  UPN=$(az ad signed-in-user show --query userPrincipalName -o tsv --only-show-errors)
  info "Tenant: $TENANT"
  info "Signed in as: $UPN"
}

lab_apps() {
  az rest --method GET \
    --url "$GRAPH/applications?\$filter=tags/any(t:t%20eq%20'$TAG')&\$select=id,appId,displayName,createdDateTime&\$count=true" \
    --headers "ConsistencyLevel=eventual" --only-show-errors --query value -o json
}

role() { # role ID VALUE DISPLAY DESCRIPTION MEMBERTYPE
  jq -n --arg id "$1" --arg v "$2" --arg d "$3" --arg desc "$4" --arg t "$5" \
    '{id:$id, value:$v, displayName:$d, description:$desc, allowedMemberTypes:[$t], isEnabled:true}'
}

bootstrap() {
  login
  local existing
  existing=$(lab_apps)
  if [[ $(jq length <<<"$existing") -gt 0 ]]; then
    jq -r '.[] | "    - \(.displayName)   appId=\(.appId)"' <<<"$existing"
    die "Applications tagged '$TAG' already exist. Run 'status' to see them or 'teardown' to start over."
  fi

  say "Looking up Microsoft Graph delegated permission IDs"
  local gs
  gs=$(az ad sp show --id "$GRAPH_APP" --query "oauth2PermissionScopes[].{v:value,id:id}" -o json --only-show-errors)
  gid() { jq -r --arg v "$1" '.[] | select(.v==$v) | .id' <<<"$gs"; }
  local G_USER_READ G_OPENID G_PROFILE G_EMAIL G_OFFLINE
  G_USER_READ=$(gid User.Read); G_OPENID=$(gid openid); G_PROFILE=$(gid profile); G_EMAIL=$(gid email); G_OFFLINE=$(gid offline_access)
  [[ -n $G_USER_READ && -n $G_OPENID ]] || die "Could not read the Microsoft Graph permission IDs."

  # ---------------------------------------------------------------- 1. API
  say "1/3 Creating the API app registration: TrustBench - API"
  local S_READ S_WRITE R_READALL R_WRITEALL
  S_READ=$(uuid); S_WRITE=$(uuid); R_READALL=$(uuid); R_WRITEALL=$(uuid)
  local api_body api API_OID API_APPID API_SP API_SECRET
  api_body=$(jq -n --arg tag "$TAG" --arg sr "$S_READ" --arg sw "$S_WRITE" --arg g "$GRAPH_APP" --arg gur "$G_USER_READ" \
    --argjson r1 "$(role "$R_READALL" Lab.Read.All 'Read all lab data' 'App-only read access (client credentials).' Application)" \
    --argjson r2 "$(role "$R_WRITEALL" Lab.Write.All 'Write all lab data' 'App-only write access (client credentials).' Application)" '{
      displayName: "TrustBench - API", signInAudience: "AzureADMyOrg", tags: [$tag],
      api: { requestedAccessTokenVersion: 2, oauth2PermissionScopes: [
        { id: $sr, value: "Lab.Read", type: "User", isEnabled: true,
          adminConsentDisplayName: "Read lab data", adminConsentDescription: "Read TrustBench data as the signed-in user.",
          userConsentDisplayName: "Read lab data", userConsentDescription: "Read TrustBench data on your behalf." },
        { id: $sw, value: "Lab.Write", type: "Admin", isEnabled: true,
          adminConsentDisplayName: "Change lab data", adminConsentDescription: "Change TrustBench data as the signed-in user." } ] },
      appRoles: [ $r1, $r2 ],
      requiredResourceAccess: [ { resourceAppId: $g, resourceAccess: [ { id: $gur, type: "Scope" } ] } ]
    }')
  api=$(graph POST /applications "$api_body")
  API_OID=$(jq -r .id <<<"$api"); API_APPID=$(jq -r .appId <<<"$api")
  retry graph PATCH "/applications/$API_OID" "{\"identifierUris\":[\"api://$API_APPID\"]}" >/dev/null
  API_SP=$(retry graph POST /servicePrincipals "{\"appId\":\"$API_APPID\",\"tags\":[\"$TAG\",\"WindowsAzureActiveDirectoryIntegratedApp\"]}" | jq -r .id)
  API_SECRET=$(retry graph POST "/applications/$API_OID/addPassword" '{"passwordCredential":{"displayName":"trustbench on-behalf-of"}}' | jq -r .secretText)
  info "appId $API_APPID  (scopes api://$API_APPID/Lab.Read, Lab.Write; app roles Lab.Read.All, Lab.Write.All)"

  # ---------------------------------------------------------------- 2. web app
  say "2/3 Creating the web app registration: TrustBench - web"
  local A_ADMIN A_EDITOR A_VIEWER web_body web WEB_OID WEB_APPID WEB_SP WEB_SECRET
  A_ADMIN=$(uuid); A_EDITOR=$(uuid); A_VIEWER=$(uuid)
  web_body=$(jq -n --arg tag "$TAG" --arg cb "$BASE/oidc/entra/callback" --arg lo "$BASE/oidc/entra/logged-out" --arg fc "$BASE/oidc/entra/frontchannel-logout" \
    --arg g "$GRAPH_APP" --arg gur "$G_USER_READ" --arg gop "$G_OPENID" --arg gpr "$G_PROFILE" --arg gem "$G_EMAIL" --arg gof "$G_OFFLINE" \
    --arg api "$API_APPID" --arg sr "$S_READ" --arg sw "$S_WRITE" --arg rr "$R_READALL" \
    --argjson ra "$(role "$A_ADMIN" Lab.Admin 'Lab Admin' 'Full access to the lab protected area.' User)" \
    --argjson re "$(role "$A_EDITOR" Lab.Editor 'Lab Editor' 'Editor area.' User)" \
    --argjson rv "$(role "$A_VIEWER" Lab.Viewer 'Lab Viewer' 'Read-only area.' User)" '{
      displayName: "TrustBench - web", signInAudience: "AzureADMyOrg", tags: [$tag],
      isFallbackPublicClient: true,
      groupMembershipClaims: "SecurityGroup",
      web: { redirectUris: [$cb, $lo], logoutUrl: $fc,
             implicitGrantSettings: { enableIdTokenIssuance: false, enableAccessTokenIssuance: false } },
      appRoles: [ $ra, $re, $rv ],
      optionalClaims: { idToken: [ {name:"email", essential:false}, {name:"login_hint", essential:false} ], accessToken: [], saml2Token: [] },
      requiredResourceAccess: [
        { resourceAppId: $g, resourceAccess: [ {id:$gur,type:"Scope"}, {id:$gop,type:"Scope"}, {id:$gpr,type:"Scope"}, {id:$gem,type:"Scope"}, {id:$gof,type:"Scope"} ] },
        { resourceAppId: $api, resourceAccess: [ {id:$sr,type:"Scope"}, {id:$sw,type:"Scope"}, {id:$rr,type:"Role"} ] } ]
    }')
  web=$(graph POST /applications "$web_body")
  WEB_OID=$(jq -r .id <<<"$web"); WEB_APPID=$(jq -r .appId <<<"$web")
  WEB_SP=$(retry graph POST /servicePrincipals "{\"appId\":\"$WEB_APPID\",\"tags\":[\"$TAG\",\"WindowsAzureActiveDirectoryIntegratedApp\"]}" | jq -r .id)
  WEB_SECRET=$(retry graph POST "/applications/$WEB_OID/addPassword" '{"passwordCredential":{"displayName":"trustbench web"}}' | jq -r .secretText)
  retry graph POST "/servicePrincipals/$WEB_SP/appRoleAssignedTo" "{\"principalId\":\"$ME\",\"resourceId\":\"$WEB_SP\",\"appRoleId\":\"$A_ADMIN\"}" >/dev/null \
    && info "Assigned you the Lab.Admin app role" || warn "Could not assign you Lab.Admin - do it under Enterprise apps → TrustBench - web → Users and groups."
  info "appId $WEB_APPID  (redirect + logout URLs, app roles, public client flows, optional claims)"

  # ---------------------------------------------------------------- 3. SAML enterprise app
  say "3/3 Creating the SAML enterprise app: TrustBench - SAML (non-gallery template)"
  local inst SAML_OID SAML_APPID SAML_SP roles saml_patch thumb S_ADMIN S_EDITOR S_VIEWER
  inst=$(graph POST "/applicationTemplates/$SAML_TEMPLATE/instantiate" '{"displayName":"TrustBench - SAML"}')
  SAML_OID=$(jq -r '.application.id // .application.objectId' <<<"$inst")
  SAML_APPID=$(jq -r '.application.appId' <<<"$inst")
  SAML_SP=$(jq -r '.servicePrincipal.id // .servicePrincipal.objectId' <<<"$inst")
  info "Waiting for the new enterprise app to replicate…"
  sleep 20
  S_ADMIN=$(uuid); S_EDITOR=$(uuid); S_VIEWER=$(uuid)
  roles=$(retry graph GET "/applications/$SAML_OID?\$select=appRoles" | jq \
    --argjson ra "$(role "$S_ADMIN" Lab.Admin 'Lab Admin' 'Full access to the lab protected area.' User)" \
    --argjson re "$(role "$S_EDITOR" Lab.Editor 'Lab Editor' 'Editor area.' User)" \
    --argjson rv "$(role "$S_VIEWER" Lab.Viewer 'Lab Viewer' 'Read-only area.' User)" '.appRoles + [$ra, $re, $rv]')
  saml_patch=$(jq -n --arg e "$SAML_ENTITY_ID" --arg acs "$BASE/saml/entra-saml/acs" --arg slo "$BASE/saml/entra-saml/slo" --arg tag "$TAG" --argjson roles "$roles" \
    '{identifierUris:[$e], web:{redirectUris:[$acs], logoutUrl:$slo}, appRoles:$roles, tags:[$tag]}')
  retry graph PATCH "/applications/$SAML_OID" "$saml_patch" >/dev/null
  retry graph PATCH "/servicePrincipals/$SAML_SP" "{\"preferredSingleSignOnMode\":\"saml\",\"loginUrl\":\"$BASE/saml/entra-saml/login\",\"tags\":[\"$TAG\",\"WindowsAzureActiveDirectoryCustomSingleSignOnApplication\",\"WindowsAzureActiveDirectoryIntegratedApp\"]}" >/dev/null
  thumb=$(retry graph POST "/servicePrincipals/$SAML_SP/addTokenSigningCertificate" "{\"displayName\":\"CN=TrustBench SAML signing\",\"endDateTime\":\"$(in_two_years)\"}" | jq -r .thumbprint)
  retry graph PATCH "/servicePrincipals/$SAML_SP" "{\"preferredTokenSigningKeyThumbprint\":\"$thumb\"}" >/dev/null
  retry graph POST "/servicePrincipals/$SAML_SP/appRoleAssignedTo" "{\"principalId\":\"$ME\",\"resourceId\":\"$SAML_SP\",\"appRoleId\":\"$S_ADMIN\"}" >/dev/null \
    && info "Assigned you the Lab.Admin app role" || warn "Could not assign you to the SAML app - do it under Users and groups."
  info "appId $SAML_APPID  (Identifier $SAML_ENTITY_ID, signing certificate $thumb)"

  # ---------------------------------------------------------------- consent
  say "Granting admin consent"
  sleep 10
  local consent_ok=1
  az ad app permission admin-consent --id "$API_APPID" --only-show-errors || consent_ok=0
  az ad app permission admin-consent --id "$WEB_APPID" --only-show-errors || consent_ok=0
  if [[ $consent_ok -eq 1 ]]; then
    info "Admin consent granted for TrustBench - API (Graph User.Read) and TrustBench - web (Graph, Lab.Read/Write, Lab.Read.All)."
  else
    warn "Admin consent failed (missing admin role?). Grant it in App registrations → <app> → API permissions → Grant admin consent."
  fi

  # ---------------------------------------------------------------- output for the lab
  say "Writing $OUT"
  jq -n --arg t "$TENANT" --arg now "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg by "$UPN" \
    --arg wa "$WEB_APPID" --arg wo "$WEB_OID" --arg ws "$WEB_SECRET" \
    --arg aa "$API_APPID" --arg ao "$API_OID" --arg as "$API_SECRET" \
    --arg sa "$SAML_APPID" --arg so "$SAML_OID" --arg ssp "$SAML_SP" --arg se "$SAML_ENTITY_ID" '{
      tenantId:$t, createdAt:$now, createdBy:$by,
      web:{appId:$wa, objectId:$wo, secret:$ws},
      api:{appId:$aa, objectId:$ao, secret:$as},
      saml:{appId:$sa, objectId:$so, servicePrincipalId:$ssp, entityId:$se}
    }' >"$OUT.tmp"
  mv "$OUT.tmp" "$OUT"
  chmod 600 "$OUT"
  chown 1000:1000 "$OUT" 2>/dev/null || true

  say "Done. Next steps"
  info "1. In the lab: Connections → 'Entra bootstrap script' → Import into connections"
  info "   (a Factory reset imports it too)."
  info "2. Connections → entra-saml → Import IdP metadata."
  info "3. Optional, to learn the manual way: open each app in the portal and compare with the guided labs."
  info "Secrets are stored only in the lab's bootstrap volume. Remove everything with: teardown"
}

status() {
  login
  local apps
  apps=$(lab_apps)
  say "Applications tagged '$TAG'"
  if [[ $(jq length <<<"$apps") -eq 0 ]]; then info "(none)"; else jq -r '.[] | "    - \(.displayName)   appId=\(.appId)   created=\(.createdDateTime)"' <<<"$apps"; fi
  say "Bootstrap output"
  if [[ -f $OUT ]]; then jq '{tenantId, createdAt, createdBy, web:.web.appId, api:.api.appId, saml:.saml.appId}' "$OUT"; else info "(no $OUT)"; fi
}

teardown() {
  login
  local apps
  apps=$(lab_apps)
  if [[ $(jq length <<<"$apps") -eq 0 ]]; then
    info "Nothing tagged '$TAG' in this tenant."
    rm -f "$OUT"
    return
  fi
  say "These app registrations and their enterprise apps (service principals) will be deleted:"
  jq -r '.[] | "    - \(.displayName)   appId=\(.appId)   created=\(.createdDateTime)"' <<<"$apps"
  echo
  local answer
  read -r -p "Type DELETE to confirm: " answer
  [[ $answer == "DELETE" ]] || die "Aborted - nothing was deleted."
  for id in $(jq -r '.[].id' <<<"$apps"); do
    graph DELETE "/applications/$id" >/dev/null && info "deleted application $id"
  done
  rm -f "$OUT"
  info "Deleted apps stay in the recycle bin for 30 days (App registrations → Deleted applications)."
}

case "$CMD" in
  bootstrap) bootstrap ;;
  status) status ;;
  teardown) teardown ;;
  login) login ;;
  *)
    echo "Usage: docker compose --profile tools run --rm entra-tools <bootstrap|status|teardown>"
    exit 1
    ;;
esac
