/** Widget models animate their face transparency (transform type 5): the gradual fades 120/170 are one black quad with such a sequence. */
import { expect, test } from 'bun:test';
import { glModel, withFaceAlpha } from '../src/media/glModel.ts';
import { faceLabelsOf, frameHasAlpha, poseModel, skinLabels, type Frame } from '../src/render/actors/anim.ts';
import type { DecodedModel } from '../src/scene/model.ts';

const model: DecodedModel = {
  x: Int32Array.of(0, 10, 0), y: Int32Array.of(0, 0, 10), z: new Int32Array(3),
  a: Int32Array.of(0, 0, 0), b: Int32Array.of(1, 1, 1), c: Int32Array.of(2, 2, 2), colors: new Uint16Array(3),
  // the first face is never drawn (render type 2), so mesh faces and model faces do not line up
  renderTypes: Int8Array.of(2, 0, 0), faceSkins: Uint8Array.of(1, 1, 2),
} as DecodedModel;

test('an alpha frame changes only the labelled faces, matched past undrawn ones', () => {
  const frame = { base: { types: [5], labels: [[1]] }, groups: [0], resetOrigin: [-1], x: [20], y: [0], z: [0] } as unknown as Frame;
  expect(frameHasAlpha(frame)).toBe(true);
  const alpha = new Uint8Array(3), out = { x: new Int32Array(3), y: new Int32Array(3), z: new Int32Array(3) };
  poseModel(model, frame, skinLabels(model), out, { base: new Uint8Array(3), faceLabels: faceLabelsOf(model), alpha });
  const gl = glModel(model, 64, 768);
  expect(gl.mesh.faces).toBe(2);
  expect(Array.from(withFaceAlpha(gl, alpha).mesh.alpha)).toEqual([255 - 160, 255]);
  expect(Array.from(gl.mesh.alpha)).toEqual([255, 255]);
});
