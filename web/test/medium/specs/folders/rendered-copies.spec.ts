import { Route } from '#lib/route.ts';
import { factory } from '#test/common/factories.ts';
import { expect, test } from '#test/medium/fixtures.ts';

// Immich fork: the hand-started "write rendered copies" job, offered for the folder being viewed. The UI
// runs in the dev locale, so text is located by its i18n key.

const FOLDER = '/photos/2016/12/16';

test.describe('write rendered copies', () => {
  test.beforeEach(({ data }) => {
    data.addAssets(
      ['FRAME_0101.NEF', 'FRAME_0102.NEF'].map((name) =>
        factory.asset({ originalFileName: name, originalPath: `${FOLDER}/${name}` }),
      ),
    );
  });

  test('starts the job for the open folder once confirmed', async ({ page, api }) => {
    await page.goto(Route.folders({ path: FOLDER }));

    await page.getByRole('button', { name: 'darkroom_write_rendered_copies', exact: true }).click();
    await page.getByRole('button', { name: 'darkroom_write_rendered_copies_confirm', exact: true }).click();

    await expect.poll(() => api.writeFotufilmRenderedCopies.calls.length).toBe(1);
    expect(api.writeFotufilmRenderedCopies).toHaveBeenCalledWith(expect.objectContaining({ body: { folder: FOLDER } }));
  });

  test('starts nothing when the confirmation is cancelled', async ({ page, api }) => {
    await page.goto(Route.folders({ path: FOLDER }));

    await page.getByRole('button', { name: 'darkroom_write_rendered_copies', exact: true }).click();
    await page.getByRole('button', { name: 'cancel', exact: true }).click();

    await expect(page.getByRole('button', { name: 'darkroom_write_rendered_copies_confirm' })).toHaveCount(0);
    expect(api.writeFotufilmRenderedCopies.calls).toHaveLength(0);
  });

  test('is not offered at the top of the folder tree', async ({ page }) => {
    await page.goto(Route.folders());

    await expect(page.getByRole('button', { name: FOLDER, exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'darkroom_write_rendered_copies', exact: true })).toHaveCount(0);
  });
});
