// Kerberos / GSS-API error messages (MIT krb5 wording) mapped to lab explanations.
import type { ErrorEntry } from './aadsts.ts';

const K = (code: string, title: string, pattern: RegExp, cause: string, fix: string) => ({ entry: { code, title, cause, fix, tags: ['kerberos'] } as ErrorEntry, pattern });

export const KRB_ERRORS = [
  K('KDC_ERR_C_PRINCIPAL_UNKNOWN (6)', 'Client not found in Kerberos database', /Client '?.*'? not found in Kerberos database|CLIENT_NOT_FOUND|C_PRINCIPAL_UNKNOWN/i, 'The user principal does not exist in the realm.', 'Create the principal (Principals tab) or fix the username / realm.'),
  K('KDC_ERR_S_PRINCIPAL_UNKNOWN (7)', 'Server not found in Kerberos database', /Server (.* )?not found in Kerberos database|S_PRINCIPAL_UNKNOWN|LOOKING_UP_SERVER/i, 'No principal exists for the SPN the client asked for (HTTP/<hostname>). In AD this is the classic "missing SPN" problem; Windows clients then fall back to NTLM.', 'Register the SPN for the host name users actually type (setspn -S HTTP/host account in AD; addprinc here), or use the canonical host name.'),
  K('KDC_ERR_PREAUTH_FAILED (24)', 'Pre-authentication failed', /Preauthentication failed|PREAUTH_FAILED|Password incorrect/i, 'The encrypted timestamp could not be decrypted with the user key: wrong password (or wrong salt / enctype).', 'Check the password. Repeated failures may lock the account in AD.'),
  K('KDC_ERR_PREAUTH_REQUIRED (25)', 'Additional pre-authentication required', /NEEDED_PREAUTH|Additional pre-authentication required/i, 'Normal first step: the KDC asks the client to prove it knows the password (PA-ENC-TIMESTAMP).', 'Nothing to fix - the client retries with pre-auth data.'),
  K('KRB_AP_ERR_SKEW (37)', 'Clock skew too great', /Clock skew too great|SKEW/i, 'Client and KDC/service clocks differ by more than the allowed skew (5 minutes by default).', 'Fix time sync (NTP / w32time). In the lab, remove the simulated skew.'),
  K('KRB_AP_ERR_BADKEYVER (44)', 'Key version mismatch (stale keytab)', /kvno \d+ not found in keytab|Key version number for principal in key table is incorrect|keytab is likely out of date|BADKEYVER/i, 'The service ticket was encrypted with a newer key version (kvno) than the one in the service keytab - the account password/key changed but the keytab was not re-exported.', 'Re-export the keytab (ktadd / ktpass) and deploy it to the service.'),
  K('KRB_AP_ERR_MODIFIED (41)', 'Message stream modified / wrong key', /Message stream modified|Decrypt integrity check failed|AP_ERR_MODIFIED|Wrong principal in request/i, 'The service could not decrypt the ticket: the keytab key does not match (duplicate SPN on two accounts, wrong account, or wrong key).', 'Make sure the SPN exists on exactly one account and the keytab belongs to it.'),
  K('No credentials cache', 'No Kerberos ticket (no TGT)', /No credentials cache found|No Kerberos credentials available|No credentials were supplied|krb5_cc_get_principal/i, 'The client has no TGT yet, so it cannot ask for a service ticket.', 'Run kinit first (on Windows the TGT comes from the interactive logon).'),
  K('Cannot find KDC', 'Cannot contact the KDC', /Cannot find KDC|Cannot contact any KDC|Cannot resolve network address for KDC/i, 'The client cannot reach a KDC for the realm (DNS/SRV records, firewall on 88/tcp+udp, krb5.conf).', 'Check krb5.conf [realms] and network reachability of port 88.'),
  K('KDC_ERR_ETYPE_NOSUPP (14)', 'Encryption type not supported', /ETYPE_NOSUPP|KDC has no support for encryption type|Bad encryption type/i, 'Client, KDC and service share no common encryption type (e.g. RC4 disabled, account without AES keys).', 'Enable AES for the account (msDS-SupportedEncryptionTypes) and regenerate keys/keytab.'),
  K('KRB_AP_ERR_TKT_EXPIRED (32)', 'Ticket expired', /Ticket expired|TKT_EXPIRED/i, 'The TGT or service ticket lifetime has passed.', 'kinit again (or renew with kinit -R).'),
  K('HTTP 401 without Negotiate', 'Client did not attempt Negotiate', /< HTTP\/1\.1 401(?![\s\S]*Authorization: Negotiate)/i, 'The client saw the Negotiate challenge but did not send a token (no TGT, or the site is not trusted for Negotiate in the browser).', 'Run kinit, and in browsers add the site to the Intranet zone / network.negotiate-auth.trusted-uris.'),
];

export function lookupKrb(text: string | undefined | null): ErrorEntry[] {
  if (!text) return [];
  return KRB_ERRORS.filter((k) => k.pattern.test(text)).map((k) => k.entry);
}
