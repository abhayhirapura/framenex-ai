import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

test('register, create a project, and persist a timeline edit', async ({ page }) => {
  const base = process.env.WEB_URL ?? 'http://localhost:3000';
  const screenshots = process.env.FRAMENEX_SCREENSHOT_DIR;
  if (screenshots) {
    await page.goto(base);
    await page.screenshot({ path: screenshots + '/home.png', animations: 'disabled' });
  }
  await page.goto(base + '/auth?mode=register');
  await page.getByLabel('Full name').fill('Browser Acceptance');
  await page.getByLabel('Email address', { exact: true }).fill(`browser-${randomUUID()}@example.test`);
  await page.locator('#password').fill('BrowserAcceptance39!');
  await page.locator('form').getByRole('button', { name: 'Create Account', exact: true }).click();
  await expect(page).toHaveURL(/\/onboarding$/, { timeout: 15_000 });
  await page.getByText(/Skip onboarding/).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  const desktopViewport = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  const section = page.getByRole('combobox', { name: 'Dashboard section' });
  await section.selectOption('trash');
  await expect(section).toHaveValue('trash');
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await section.selectOption('projects');
  if (desktopViewport) await page.setViewportSize(desktopViewport);
  await page.getByRole('button', { name: 'New Project', exact: true }).click();
  const project = page.getByRole('dialog', { name: 'Create New Project' });
  await project.getByLabel('Project Title').fill('Browser edit acceptance');
  await project.getByRole('button', { name: 'Open in Editor' }).click();
  await page.goto(base + '/dashboard');
  await expect(page.getByText('Browser edit acceptance', { exact: true })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Sort projects' })).toBeVisible();
  await page.getByRole('button', { name: 'Rename Browser edit acceptance' }).click();
  await page.getByRole('textbox', { name: 'Rename Browser edit acceptance' }).fill('Browser edit acceptance renamed');
  await page.getByRole('button', { name: 'Save project name' }).click();
  await expect(page.getByText('Browser edit acceptance renamed', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Browser edit acceptance renamed' }).click();
  await expect(page).toHaveURL(/\/editor\/[a-f0-9]{24}$/);
  await expect(page.getByTestId('editor-workspace')).toBeVisible();
  await expect(page.getByTestId('editor-inspector')).toBeVisible();
  await expect(page.getByTestId('editor-timeline')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Fullscreen preview' })).toBeVisible();
  const saved = page.waitForResponse((response) =>
    response.request().method() === 'POST' && response.url().endsWith('/timeline/ops'));
  await page.getByRole('button', { name: 'Add Text Overlay', exact: true }).click();
  expect((await saved).ok()).toBe(true);
  await expect(page.getByRole('status')).toContainText('Saved');
  await page.reload();
  await expect(page.getByText('Your Title Here', { exact: true }).first()).toBeVisible();
  const duplicate = page.waitForResponse((response) =>
    response.request().method() === 'POST' && response.url().endsWith('/timeline/ops'));
  await page.getByRole('button', { name: 'Title Hook' }).first().click();
  await page.getByRole('button', { name: 'Duplicate', exact: true }).click();
  expect((await duplicate).ok()).toBe(true);
  await expect(page.getByRole('button', { name: 'Title Hook' })).toHaveCount(2);
  if (screenshots) await page.screenshot({ path: screenshots + '/editor.png', animations: 'disabled' });
});
