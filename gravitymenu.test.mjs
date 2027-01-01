import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const GravityMenu = require('./gravitymenu.js');

test('dockPosition keeps the offset from each edge', () => {
  // viewport 390, button 60, offset 96 -> right dock x = 390 - 96 - 60
  assert.equal(GravityMenu.dockPosition('left', 390, 60, 96), 96);
  assert.equal(GravityMenu.dockPosition('right', 390, 60, 96), 234);
});

test('offset is clamped so dock positions never cross', () => {
  assert.equal(GravityMenu.clampOffset(500, 390, 60), 165);
  assert.equal(
    GravityMenu.dockPosition('left', 390, 60, 500),
    GravityMenu.dockPosition('right', 390, 60, 500)
  );
});

test('followPosition maps tilt onto the travel between docks', () => {
  assert.equal(GravityMenu.followPosition(-30, 30, 390, 60, 24), 24);
  assert.equal(GravityMenu.followPosition(30, 30, 390, 60, 24), 306);
  assert.equal(GravityMenu.followPosition(0, 30, 390, 60, 24), 165);
  // beyond the range it clamps instead of leaving the screen
  assert.equal(GravityMenu.followPosition(90, 30, 390, 60, 24), 306);
});

test('nudge previews a move only toward the opposite side', () => {
  assert.equal(GravityMenu.nudgeAmount(20, 'right', 6, 15), 0);
  assert.equal(GravityMenu.nudgeAmount(-20, 'right', 6, 15), -10);
  assert.ok(GravityMenu.nudgeAmount(-10, 'right', 6, 15) < 0);
  assert.ok(GravityMenu.nudgeAmount(-10, 'right', 6, 15) > -10);
});

test('TiltTrigger fires after the hold, then needs the dead zone to re-arm', () => {
  const trigger = new GravityMenu.TiltTrigger({ threshold: 15, holdMs: 250, deadZone: 6 });
  assert.equal(trigger.update(20, 'left', 0), null);      // candidate starts
  assert.equal(trigger.update(20, 'left', 200), null);    // not held long enough
  assert.equal(trigger.update(20, 'right', 300), null);   // already there: consumed
  assert.equal(trigger.update(-20, 'right', 400), null);  // disarmed, no bounce
  assert.equal(trigger.update(0, 'right', 500), null);    // back in dead zone: re-arm
  assert.equal(trigger.update(-20, 'right', 600), null);
  assert.equal(trigger.update(-20, 'right', 900), 'left');
});

test('TiltTrigger resets the candidate when tilt drops below threshold', () => {
  const trigger = new GravityMenu.TiltTrigger({ threshold: 15, holdMs: 250, deadZone: 6 });
  assert.equal(trigger.update(20, 'left', 0), null);
  assert.equal(trigger.update(10, 'left', 200), null);    // dropped: candidate reset
  assert.equal(trigger.update(20, 'left', 300), null);    // candidate restarts here
  assert.equal(trigger.update(20, 'left', 500), null);    // only 200ms held
  assert.equal(trigger.update(20, 'left', 600), 'right');
});

test('tiltFromOrientation picks the roll axis for each screen angle', () => {
  // portrait: gamma is the left/right tilt
  assert.equal(GravityMenu.tiltFromOrientation(60, 20, 0), 20);
  // landscape-primary: beta, same sign convention (positive = right down)
  assert.equal(GravityMenu.tiltFromOrientation(20, -88, 90), 20);
  // portrait upside down: gamma flips
  assert.equal(GravityMenu.tiltFromOrientation(-60, 20, 180), -20);
  // landscape-secondary: beta flips
  assert.equal(GravityMenu.tiltFromOrientation(20, 88, 270), -20);
  assert.equal(GravityMenu.tiltFromOrientation(null, 20, 0), null);
});

test('resolveQuadrant falls back to viewport aspect and gamma sign', () => {
  // angle agrees with the viewport: trust it
  assert.equal(GravityMenu.resolveQuadrant(0, 390, 844, 10), 0);
  assert.equal(GravityMenu.resolveQuadrant(90, 844, 390, -88), 1);
  assert.equal(GravityMenu.resolveQuadrant(270, 844, 390, 88), 3);
  // iOS Safari: angle stuck at 0 after rotating to landscape.
  // gamma sign tells the two landscape directions apart.
  assert.equal(GravityMenu.resolveQuadrant(0, 844, 390, -88), 1);
  assert.equal(GravityMenu.resolveQuadrant(0, 844, 390, 88), 3);
  // angle stuck at 90 after rotating back to portrait
  assert.equal(GravityMenu.resolveQuadrant(90, 390, 844, 10), 0);
});
