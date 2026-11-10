// Menu, in-page help and the "jump to" palette - no IdP needed.
import { expect, test, type Locator } from '@playwright/test';

test('sidebar groups the pages and marks the current one', async ({ page }) => {
  await page.goto('/test/saml');
  const nav = page.getByRole('navigation', { name: 'Main' });
  for (const section of ['Start here', 'Set up', 'Test sign-in', 'Identity & access', 'Troubleshoot']) await expect(nav.getByText(section, { exact: true })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'SAML 2.0' })).toHaveAttribute('aria-current', 'page');
  await expect(page).toHaveTitle('SAML 2.0 · TrustBench');
  await nav.getByRole('link', { name: 'Sign-in debugger' }).click();
  await expect(page).toHaveURL(/\/debug$/);
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('Troubleshoot');
});

test('every page has a "How to use this page" panel that opens and stays open', async ({ page }) => {
  await page.goto('/kerberos');
  const toggle = page.getByRole('button', { name: /How to use this page/ });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const panel = page.locator('#page-help');
  await expect(panel.getByRole('listitem').first()).toBeVisible();
  await expect(panel.getByRole('link', { name: /first Kerberos ticket/i })).toHaveAttribute('href', '/labs/kerberos-first-ticket');
  await page.reload();
  await expect(page.getByRole('button', { name: /How to use this page/ })).toHaveAttribute('aria-expanded', 'true');
  // The header button and the "?" key toggle the same panel.
  await page.getByRole('button', { name: 'Help', exact: true }).click();
  await expect(page.locator('#page-help')).toBeHidden();
  await page.keyboard.press('?');
  await expect(page.locator('#page-help')).toBeVisible();

  for (const path of ['/', '/labs', '/flows', '/entra', '/connections', '/test/oidc', '/test/oauth2', '/test/saml', '/scim-lab', '/rbac', '/lifecycle', '/debug', '/trace', '/tools', '/about']) {
    await page.goto(path);
    await expect(page.getByRole('button', { name: /How to use this page/ }), path).toBeVisible();
  }
});

test('Ctrl+K jumps to a page or a lab', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'Jump to a page or lab' });
  await dialog.getByRole('textbox').fill('device code');
  await expect(dialog.getByRole('button', { name: /Device code flow/ })).toBeVisible();
  await dialog.getByRole('textbox').fill('lifecycle');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/lifecycle$/);
  await expect(dialog).toBeHidden();
});

test('mobile: the menu opens as a drawer and closes on navigation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Open menu' }).click();
  const drawer = page.getByRole('dialog', { name: 'Menu' });
  await drawer.getByRole('link', { name: 'Protocol trace' }).click();
  await expect(page).toHaveURL(/\/trace$/);
  await expect(drawer).toBeHidden();
});

test('About page, Sponsor link and footer credit: author links open in a new tab', async ({ page }) => {
  const external = async (link: Locator, href: string) => {
    await expect(link).toHaveAttribute('href', href);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  };
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await external(page.getByRole('link', { name: 'Sponsor', exact: true }), 'https://github.com/sponsors/jahmed-cloud');
  await expect(page.locator('footer')).toContainText('Built by Junaid Ahmed · jahmed.cloud');
  await external(page.locator('footer').getByRole('link', { name: 'jahmed.cloud', exact: true }), 'https://jahmed.cloud');

  await nav.getByRole('link', { name: 'About' }).click();
  await expect(page).toHaveURL(/\/about$/);
  await expect(page).toHaveTitle('About · TrustBench');
  const main = page.getByRole('main');
  await external(main.getByRole('link', { name: 'jahmed.cloud', exact: true }), 'https://jahmed.cloud');
  await external(main.getByRole('link', { name: 'github.com/jahmed-cloud' }), 'https://github.com/jahmed-cloud');
  await expect(main.getByRole('link', { name: 'iam@jahmed.cloud' })).toHaveAttribute('href', 'mailto:iam@jahmed.cloud');
  await external(main.getByRole('link', { name: /Sponsor/ }), 'https://github.com/sponsors/jahmed-cloud');

  // Phone width: the Sponsor link is in the menu drawer, the credit stays in the footer.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('footer')).toBeVisible();
  await page.getByRole('button', { name: 'Open menu' }).click();
  await external(page.getByRole('dialog', { name: 'Menu' }).getByRole('link', { name: 'Sponsor', exact: true }), 'https://github.com/sponsors/jahmed-cloud');
});
