/*
 * gravitymenu
 *
 * A bottom-docked menu button that slides to the downhill side when the
 * phone is tilted, so it stays under whichever thumb is holding the phone.
 *
 * Two modes:
 *   dock   (default) The button rests at the left or right bottom corner.
 *          Tilting past a threshold for a short hold moves it to the
 *          downhill side, where it stays until the next deliberate tilt.
 *          The target never moves while you are aiming at it.
 *   follow The button position tracks the tilt angle continuously.
 *          Playful, but the target moves while you aim. Kept for comparison.
 *
 * No dependencies. Works as a plain script (window.GravityMenu) and can be
 * required from Node for testing the pure helpers.
 */
(function (global) {
  'use strict';

  var DEFAULTS = {
    mode: 'dock',          // 'dock' | 'follow'
    threshold: 15,         // degrees from baseline that trigger a dock move
    holdMs: 250,           // how long the threshold must be exceeded
    deadZone: 6,           // degrees; tilt must return inside this to re-arm
    offset: 24,            // px from the screen edge to the button edge
    bottomOffset: 20,      // px above the safe-area bottom inset
    followRange: 30,       // degrees of tilt mapped to the full travel in follow mode
    vibrate: false,        // navigator.vibrate(10) on dock change, where available
    onDock: null,          // function(side)  side: 'left' | 'right'
    onTilt: null,          // function({gamma, relative, baseline, dock, armed})
    onSensorStatus: null   // function(status) 'granted'|'denied'|'unsupported'|'no-events'|'simulated'
  };

  /* ---------- pure helpers (unit-testable) ---------- */

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  // The offset can never push the two dock positions past each other.
  function clampOffset(offset, viewportWidth, buttonSize) {
    var max = Math.max(0, (viewportWidth - buttonSize) / 2);
    return clamp(offset, 0, max);
  }

  // x coordinate (left edge of the button) for a docked side.
  function dockPosition(side, viewportWidth, buttonSize, offset) {
    var inset = clampOffset(offset, viewportWidth, buttonSize);
    return side === 'left' ? inset : viewportWidth - inset - buttonSize;
  }

  // x coordinate in follow mode: relative tilt in [-range, range] maps
  // linearly onto the travel between the two dock positions.
  function followPosition(relative, range, viewportWidth, buttonSize, offset) {
    var left = dockPosition('left', viewportWidth, buttonSize, offset);
    var right = dockPosition('right', viewportWidth, buttonSize, offset);
    var t = (clamp(relative, -range, range) + range) / (2 * range);
    return left + (right - left) * t;
  }

  // Preview nudge in dock mode: once the tilt leaves the dead zone toward
  // the opposite side, the button leans up to 10px that way, hinting that
  // holding the tilt will move it. No nudge toward the side it already
  // rests on, so it never creeps into the screen edge.
  function nudgeAmount(relative, dockSide, deadZone, threshold) {
    var targetSide = relative > 0 ? 'right' : 'left';
    if (targetSide === dockSide) return 0;
    var span = Math.max(1, threshold - deadZone);
    var amount = clamp((Math.abs(relative) - deadZone) / span, 0, 1) * 10;
    return targetSide === 'right' ? amount : -amount;
  }

  /*
   * Effective left/right tilt of the screen (positive = right side down)
   * from a deviceorientation sample, for each screen orientation angle.
   * In portrait the roll shows up in gamma; in landscape it shows up in
   * beta, with the sign flipping between the two landscape directions.
   */
  function tiltFromOrientation(beta, gamma, angle) {
    if (beta === null || beta === undefined ||
        gamma === null || gamma === undefined) return null;
    var quadrant = ((Math.round((angle || 0) / 90) % 4) + 4) % 4;
    if (quadrant === 1) return beta;    // landscape-primary (90)
    if (quadrant === 2) return -gamma;  // portrait upside down (180)
    if (quadrant === 3) return -beta;   // landscape-secondary (270)
    return gamma;                       // portrait (0)
  }

  /*
   * Which quadrant (0 portrait, 1 landscape-primary, 2 upside down,
   * 3 landscape-secondary) the screen is in. screen.orientation.angle
   * does not reliably follow rotation on iOS Safari, so cross-check it
   * against the viewport aspect ratio: if the viewport is landscape but
   * the angle claims portrait, infer the landscape direction from the
   * sign of gamma (about -90 in landscape-primary, +90 in secondary).
   */
  function resolveQuadrant(angle, width, height, gamma) {
    var quadrant = ((Math.round((angle || 0) / 90) % 4) + 4) % 4;
    var landscapeViewport = width > height;
    if (landscapeViewport && quadrant % 2 === 0) {
      return gamma < 0 ? 1 : 3;
    }
    if (!landscapeViewport && quadrant % 2 === 1) {
      return 0;
    }
    return quadrant;
  }

  /*
   * Tilt trigger state machine for dock mode.
   * Feed it relative tilt samples with timestamps; it returns the side to
   * dock to when a deliberate tilt completes, or null otherwise.
   * After firing (or after a threshold crossing toward the current side)
   * it disarms until the tilt returns inside the dead zone, so one
   * gesture cannot bounce the button back and forth.
   */
  function TiltTrigger(options) {
    this.threshold = options.threshold;
    this.holdMs = options.holdMs;
    this.deadZone = options.deadZone;
    this.armed = true;
    this.candidateSide = null;
    this.candidateSince = 0;
  }

  TiltTrigger.prototype.update = function (relative, dockSide, now) {
    if (Math.abs(relative) <= this.deadZone) {
      this.armed = true;
      this.candidateSide = null;
      return null;
    }
    if (!this.armed || Math.abs(relative) < this.threshold) {
      if (Math.abs(relative) < this.threshold) this.candidateSide = null;
      return null;
    }
    var side = relative > 0 ? 'right' : 'left';
    if (this.candidateSide !== side) {
      this.candidateSide = side;
      this.candidateSince = now;
      return null;
    }
    if (now - this.candidateSince < this.holdMs) return null;
    this.armed = false;
    this.candidateSide = null;
    return side === dockSide ? null : side;
  };

  /* ---------- main class ---------- */

  function GravityMenu(button, options) {
    if (!button) throw new Error('GravityMenu: button element is required');
    this.button = button;
    this.options = Object.assign({}, DEFAULTS, options || {});
    this.dockSide = 'right';
    this.baseline = null;      // gamma captured as "how the phone is normally held"
    this.gamma = null;         // latest raw gamma
    this.smoothed = null;      // low-pass filtered gamma
    this.relative = 0;
    this.sensorActive = false;
    this.simulated = false;
    this.trigger = new TiltTrigger(this.options);
    this._drag = null;
    this._candidateTimer = null;
    this._suppressClick = false;
    this._destroyed = false;

    button.classList.add('gravitymenu-button');
    this._applyBottomOffset();
    this._place(false);

    this._onOrientation = this._handleOrientation.bind(this);
    this._onResize = this._place.bind(this, false);
    this._onPointerDown = this._handlePointerDown.bind(this);
    this._onPointerMove = this._handlePointerMove.bind(this);
    this._onPointerUp = this._handlePointerUp.bind(this);
    this._onClickCapture = this._handleClickCapture.bind(this);

    global.addEventListener('resize', this._onResize);
    global.addEventListener('orientationchange', this._onResize);
    button.addEventListener('pointerdown', this._onPointerDown);
    button.addEventListener('pointermove', this._onPointerMove);
    button.addEventListener('pointerup', this._onPointerUp);
    button.addEventListener('pointercancel', this._onPointerUp);
    button.addEventListener('click', this._onClickCapture, true);
  }

  GravityMenu.prototype._viewportWidth = function () {
    return global.innerWidth || document.documentElement.clientWidth;
  };

  GravityMenu.prototype._buttonSize = function () {
    return this.button.offsetWidth || 60;
  };

  GravityMenu.prototype._applyBottomOffset = function () {
    this.button.style.setProperty('--gravitymenu-bottom', this.options.bottomOffset + 'px');
  };

  GravityMenu.prototype._place = function (animate) {
    var width = this._viewportWidth();
    var size = this._buttonSize();
    var x;
    if (this._drag && this._drag.moved) {
      x = this._drag.x;
    } else if (this.options.mode === 'follow') {
      x = followPosition(this.relative, this.options.followRange, width, size, this.options.offset);
    } else {
      x = dockPosition(this.dockSide, width, size, this.options.offset) +
        nudgeAmount(this.relative, this.dockSide, this.options.deadZone, this.options.threshold);
    }
    var reduced = global.matchMedia &&
      global.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.button.style.transition = animate && !reduced
      ? 'transform 480ms cubic-bezier(.2, 1.35, .35, 1)'
      : (this.options.mode === 'follow' && !reduced ? 'transform 120ms linear' : 'none');
    this.button.style.transform = 'translate3d(' + x + 'px, 0, 0)';
    this._x = x;
  };

  /* ----- sensor ----- */

  /*
   * Start listening to deviceorientation. On iOS this must be called from
   * a user gesture (tap), because Safari gates the sensor behind
   * DeviceOrientationEvent.requestPermission().
   * Resolves to 'granted' | 'denied' | 'unsupported' | 'no-events'.
   * 'no-events' means permission was granted but no sample arrived in
   * time, which happens inside some embedded WebViews; the listener stays
   * attached, so late samples still start working.
   */
  GravityMenu.prototype.enableSensor = function () {
    var self = this;
    this.simulated = false;
    if (typeof global.DeviceOrientationEvent === 'undefined') {
      this._sensorStatus('unsupported');
      return Promise.resolve('unsupported');
    }
    var request = global.DeviceOrientationEvent.requestPermission;
    var permission;
    try {
      permission = typeof request === 'function'
        ? request.call(global.DeviceOrientationEvent)
        : Promise.resolve('granted');
    } catch (e) {
      this._sensorStatus('denied');
      return Promise.resolve('denied');
    }
    return permission.then(function (state) {
      if (state !== 'granted') {
        self._sensorStatus('denied');
        return 'denied';
      }
      if (!self.sensorActive) {
        global.addEventListener('deviceorientation', self._onOrientation);
        self.sensorActive = true;
      }
      return new Promise(function (resolve) {
        var started = Date.now();
        (function check() {
          if (self.gamma !== null) {
            self._sensorStatus('granted');
            resolve('granted');
          } else if (Date.now() - started > 2500) {
            self._sensorStatus('no-events');
            resolve('no-events');
          } else {
            setTimeout(check, 100);
          }
        })();
      });
    }).catch(function () {
      self._sensorStatus('denied');
      return 'denied';
    });
  };

  GravityMenu.prototype._sensorStatus = function (status) {
    if (this.options.onSensorStatus) this.options.onSensorStatus(status);
  };

  GravityMenu.prototype._handleOrientation = function (event) {
    if (this.simulated) return;
    var angle = 0;
    if (global.screen && global.screen.orientation &&
        typeof global.screen.orientation.angle === 'number') {
      angle = global.screen.orientation.angle;
    } else if (typeof global.orientation === 'number') {
      angle = global.orientation;
    }
    var quadrant = resolveQuadrant(
      angle, global.innerWidth || 0, global.innerHeight || 0, event.gamma);
    // Near-vertical portrait (|beta| close to 90) is the Euler-angle
    // singularity: gamma becomes unstable and can flip sign. Freeze
    // instead of letting the button jump; samples resume on their own
    // once the phone comes back to a normal holding angle.
    if ((quadrant === 0 || quadrant === 2) &&
        event.beta !== null && event.beta !== undefined &&
        Math.abs(event.beta) > 85) return;
    var tilt = tiltFromOrientation(event.beta, event.gamma, quadrant * 90);
    if (tilt === null) return;
    if (this._quadrant !== undefined && this._quadrant !== quadrant) {
      // The tilt axis changed (portrait <-> landscape): the old baseline
      // is in different units, so recalibrate from the next sample.
      this.baseline = null;
      this.smoothed = null;
      this.trigger.armed = true;
      this.trigger.candidateSide = null;
    }
    this._quadrant = quadrant;
    this._sample(tilt);
  };

  // Feed a simulated relative tilt (degrees from baseline) through the
  // same pipeline as real sensor samples. Pass null to stop simulating.
  GravityMenu.prototype.setSimulatedTilt = function (relative) {
    if (relative === null || relative === undefined) {
      this.simulated = false;
      return;
    }
    if (!this.simulated) {
      this.simulated = true;
      this._sensorStatus('simulated');
    }
    if (this.baseline === null) this.baseline = 0;
    this._sample(this.baseline + relative, true);
  };

  GravityMenu.prototype._sample = function (gamma, instant) {
    this.gamma = gamma;
    if (this.smoothed === null || instant) {
      this.smoothed = gamma;
    } else {
      // Clamp the per-sample step so a single unstable sensor reading
      // (e.g. gamma flipping near vertical) cannot yank the smoothed
      // tilt across the threshold. A real, sustained tilt still
      // converges within a few samples.
      var step = clamp(gamma - this.smoothed, -15, 15);
      this.smoothed = this.smoothed + step * 0.35;
    }
    if (this.baseline === null) this.baseline = this.smoothed;
    this.relative = this.smoothed - this.baseline;

    if (this.options.mode === 'dock' && !(this._drag && this._drag.moved)) {
      var side = this.trigger.update(this.relative, this.dockSide, Date.now());
      if (side) this.dock(side);
      else this._place(false);
      this._scheduleCandidateCheck();
    } else {
      this._place(false);
    }
    if (this.options.onTilt) {
      this.options.onTilt({
        gamma: this.gamma,
        relative: this.relative,
        baseline: this.baseline,
        dock: this.dockSide,
        armed: this.trigger.armed,
        quadrant: this._quadrant
      });
    }
  };

  /*
   * Real sensors sample continuously, but a simulated tilt (or a sensor
   * that goes quiet while held past the threshold) may produce no further
   * samples for the hold time to elapse against. Re-check once the hold
   * would complete, using the latest relative tilt.
   */
  GravityMenu.prototype._scheduleCandidateCheck = function () {
    var self = this;
    if (this._candidateTimer !== null) {
      clearTimeout(this._candidateTimer);
      this._candidateTimer = null;
    }
    if (!this.trigger.candidateSide) return;
    var wait = Math.max(0, this.trigger.holdMs - (Date.now() - this.trigger.candidateSince)) + 10;
    this._candidateTimer = setTimeout(function () {
      self._candidateTimer = null;
      if (self._destroyed || self.options.mode !== 'dock') return;
      var side = self.trigger.update(self.relative, self.dockSide, Date.now());
      if (side) self.dock(side);
      else self._place(false);
    }, wait);
  };

  // Treat the current holding angle as neutral.
  GravityMenu.prototype.calibrate = function () {
    if (this.smoothed !== null) this.baseline = this.smoothed;
    else this.baseline = null;
    this.relative = 0;
    this.trigger.armed = true;
    this.trigger.candidateSide = null;
    this._place(false);
  };

  /* ----- positioning API ----- */

  GravityMenu.prototype.dock = function (side) {
    var changed = side !== this.dockSide;
    this.dockSide = side;
    this._place(true);
    if (changed) {
      if (this.options.vibrate && navigator.vibrate) navigator.vibrate(10);
      if (this.options.onDock) this.options.onDock(side);
      this.button.dispatchEvent(new CustomEvent('gravitymenu:dock', {
        bubbles: true,
        detail: { side: side }
      }));
    }
  };

  GravityMenu.prototype.setMode = function (mode) {
    this.options.mode = mode;
    if (this._candidateTimer !== null) {
      clearTimeout(this._candidateTimer);
      this._candidateTimer = null;
    }
    this.trigger.armed = true;
    this.trigger.candidateSide = null;
    this._place(true);
  };

  GravityMenu.prototype.setOffset = function (offset) {
    this.options.offset = offset;
    this._place(true);
  };

  GravityMenu.prototype.setThreshold = function (threshold) {
    this.options.threshold = threshold;
    this.trigger.threshold = threshold;
  };

  GravityMenu.prototype.setHoldMs = function (holdMs) {
    this.options.holdMs = holdMs;
    this.trigger.holdMs = holdMs;
  };

  /* ----- drag fallback ----- */

  GravityMenu.prototype._handlePointerDown = function (event) {
    // A drag on touch may never produce a click, leaving the suppression
    // armed to swallow the next genuine tap. A new pointer down means
    // any pending suppression is stale.
    this._suppressClick = false;
    this._drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startButtonX: this._x || 0,
      x: this._x || 0,
      moved: false
    };
    if (this.button.setPointerCapture) {
      try { this.button.setPointerCapture(event.pointerId); } catch (e) { /* noop */ }
    }
  };

  GravityMenu.prototype._handlePointerMove = function (event) {
    var drag = this._drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    var dx = event.clientX - drag.startX;
    if (!drag.moved && Math.abs(dx) < 6) return;
    drag.moved = true;
    var max = this._viewportWidth() - this._buttonSize();
    drag.x = clamp(drag.startButtonX + dx, 0, max);
    this._place(false);
  };

  GravityMenu.prototype._handlePointerUp = function (event) {
    var drag = this._drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    this._drag = null;
    if (drag.moved) {
      this._suppressClick = true;
      var center = drag.x + this._buttonSize() / 2;
      this.dock(center < this._viewportWidth() / 2 ? 'left' : 'right');
    }
  };

  GravityMenu.prototype._handleClickCapture = function (event) {
    if (this._suppressClick) {
      this._suppressClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };

  GravityMenu.prototype.destroy = function () {
    if (this._destroyed) return;
    this._destroyed = true;
    if (this._candidateTimer !== null) clearTimeout(this._candidateTimer);
    global.removeEventListener('resize', this._onResize);
    global.removeEventListener('orientationchange', this._onResize);
    if (this.sensorActive) global.removeEventListener('deviceorientation', this._onOrientation);
    this.button.removeEventListener('pointerdown', this._onPointerDown);
    this.button.removeEventListener('pointermove', this._onPointerMove);
    this.button.removeEventListener('pointerup', this._onPointerUp);
    this.button.removeEventListener('pointercancel', this._onPointerUp);
    this.button.removeEventListener('click', this._onClickCapture, true);
    this.button.classList.remove('gravitymenu-button');
    this.button.style.transform = '';
    this.button.style.transition = '';
  };

  GravityMenu.clampOffset = clampOffset;
  GravityMenu.dockPosition = dockPosition;
  GravityMenu.followPosition = followPosition;
  GravityMenu.nudgeAmount = nudgeAmount;
  GravityMenu.tiltFromOrientation = tiltFromOrientation;
  GravityMenu.resolveQuadrant = resolveQuadrant;
  GravityMenu.TiltTrigger = TiltTrigger;
  GravityMenu.DEFAULTS = DEFAULTS;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = GravityMenu;
  } else {
    global.GravityMenu = GravityMenu;
  }
})(typeof window !== 'undefined' ? window : globalThis);
