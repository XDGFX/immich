import { LOCAL_CONTROLS } from '#lib/darkroom/mask-controls.ts';
import { LOCAL_ADJUSTMENTS, UNRENDERED_LOCALS } from '@immich/edit-model';

describe('the local sliders of a mask', () => {
  const offered = LOCAL_CONTROLS.flatMap((group) => group.controls.map((control) => control.key));

  it('are every local adjustment the engine renders, and none it does not', () => {
    const rendered = Object.keys(LOCAL_ADJUSTMENTS).filter((key) => !UNRENDERED_LOCALS.includes(key));

    expect(offered.toSorted()).toEqual(rendered.toSorted());
    expect(UNRENDERED_LOCALS).toEqual(['moire', 'defringe']);
  });

  it('leave the adjustments without a slider in the model, so an imported mask keeps them', () => {
    for (const key of UNRENDERED_LOCALS) {
      expect(LOCAL_ADJUSTMENTS[key], key).toBeDefined();
    }
  });
});
