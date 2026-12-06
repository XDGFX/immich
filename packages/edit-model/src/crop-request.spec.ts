import { describe, expect, it } from 'vitest';
import { CROP_REQUEST_VERSION, cropField, cropRequest } from './crop-request.js';
import { defaultParts, newEdit } from './edit.js';
import { ENGINE_REQUEST_VERSION, toEngineRequest } from './engine-request.js';

const cropped = () => ({
  ...defaultParts().crop,
  left: 0.1,
  top: 0.05,
  right: 0.9,
  bottom: 0.8,
  angle: -3.5,
  quarterTurns: 1,
  mirror: true,
});

describe('cropRequest', () => {
  it('is null for an uncropped part: the whole photograph', () => {
    expect(cropRequest(defaultParts().crop)).toBeNull();
  });

  it("sends Lightroom's parameters as they are, switched on", () => {
    expect(cropRequest(cropped())).toEqual({
      enabled: true,
      quarterTurns: 1,
      mirror: true,
      angle: -3.5,
      left: 0.1,
      top: 0.05,
      right: 0.9,
      bottom: 0.8,
    });
  });

  it('sends a turn alone, with the whole photograph as its edges', () => {
    expect(cropRequest({ ...defaultParts().crop, quarterTurns: 2 })).toMatchObject({
      enabled: true,
      quarterTurns: 2,
      left: 0,
      right: 1,
    });
  });
});

describe('the crop in the engine request', () => {
  it('is left out before request version 4, which the engine would refuse', () => {
    expect(cropField(cropped(), CROP_REQUEST_VERSION - 1)).toEqual({});
  });

  it('is sent from request version 4 when there is a crop', () => {
    expect(cropField(cropped(), CROP_REQUEST_VERSION)).toEqual({ crop: cropRequest(cropped()) });
    expect(cropField(defaultParts().crop, CROP_REQUEST_VERSION)).toEqual({});
  });

  it("is in toEngineRequest's request, whose version takes it", () => {
    const edit = newEdit({ id: 'e', name: 'n' });
    edit.parts.crop = cropped();

    expect(ENGINE_REQUEST_VERSION).toBeGreaterThanOrEqual(CROP_REQUEST_VERSION);
    expect(toEngineRequest(edit).crop).toEqual(cropRequest(cropped()));
  });

  it('is the whole photograph, still turned, for corners that enclose nothing', () => {
    const empty = { ...cropped(), left: 0.4, right: 0.4, top: 0.7, bottom: 0.7, quarterTurns: 3 };

    expect(cropRequest(empty)).toMatchObject({ quarterTurns: 3, angle: 0, left: 0, top: 0, right: 1, bottom: 1 });
    expect(cropRequest({ ...empty, quarterTurns: 0, mirror: false })).toBeNull();
  });

  it('is left out for crop mode, which draws its frame over the whole photograph', () => {
    const edit = newEdit({ id: 'e', name: 'n' });
    edit.parts.crop = { ...cropped(), quarterTurns: 1, mirror: true };

    expect(toEngineRequest(edit, { crop: false })).not.toHaveProperty('crop');
  });
});
