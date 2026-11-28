import test from 'node:test';
import assert from 'node:assert/strict';
import { iframeRectToParentRect, computeFloatingCoords } from '../app/popover-manager.mjs';

test('popover-manager: iframeRectToParentRect translates inner rect into parent viewport space', () => {
  const fakeIframe = { getBoundingClientRect: () => ({ left: 420, top: 120, width: 800, height: 450 }) };
  const out = iframeRectToParentRect(fakeIframe, { left: 100, top: 80, right: 300, bottom: 160, width: 200, height: 80 });
  assert.deepEqual(out, { left: 520, top: 200, right: 720, bottom: 280, width: 200, height: 80 });
});

test('popover-manager: computeFloatingCoords flips from top to bottom when anchor is near top edge and clamps X', () => {
  const nearTop = computeFloatingCoords(
    { left: 20, top: 15, right: 120, bottom: 55, width: 100, height: 40 },
    260,
    44,
    { preferredSide: 'top', vw: 1280, vh: 760 }
  );
  assert.equal(nearTop.side, 'bottom');
  assert.ok(nearTop.left >= 12 && nearTop.left + 260 <= 1280 - 12);
  assert.ok(nearTop.top >= 55);

  const centered = computeFloatingCoords(
    { left: 500, top: 300, right: 700, bottom: 380, width: 200, height: 80 },
    220,
    40,
    { preferredSide: 'top', vw: 1280, vh: 760 }
  );
  assert.equal(centered.side, 'top');
  assert.equal(centered.left, 490);
  assert.equal(centered.top, 250);
});
