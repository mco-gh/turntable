// The turntable itself: the spinning platter and record, the tone arm, the
// speakers, and the record-changing animation. Geometry is in the deck drawing's
// own units (its viewBox is 100 × 70).

const C = { x: 38, y: 35.4 };          // platter center
const PIVOT = { x: 82, y: 13 };        // tone arm pivot
const STYLUS0 = { x: 79.0, y: 64.97 }; // the stylus tip with the arm at rest (0°)
// Record sizes, in deck units: the record's radius, the lead-in groove, the last
// groove, and the run-out groove. A 12" LP, and a 7" single (an old-school 45).
const SIZES = {
  12: { r: 29.3, outer: 28.4, inner: 10.9, runout: 10.0 },
  7: { r: 17.1, outer: 16.4, inner: 10.6, runout: 10.0 },
};
const REST = { phi: 0, lift: 0 };

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

function stylusAt(phiDeg) {
  const a = (phiDeg * Math.PI) / 180;
  const vx = STYLUS0.x - PIVOT.x;
  const vy = STYLUS0.y - PIVOT.y;
  return { x: PIVOT.x + vx * Math.cos(a) - vy * Math.sin(a), y: PIVOT.y + vx * Math.sin(a) + vy * Math.cos(a) };
}

/** The arm angle that puts the stylus at radius r from the spindle. */
export function phiForRadius(r) {
  let lo = 0;
  let hi = 70;
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2;
    const s = stylusAt(mid);
    if (Math.hypot(s.x - C.x, s.y - C.y) > r) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}


function rectTransform(from, to) {
  return `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`;
}

export class Deck {
  constructor(els) {
    this.el = els;
    this.phi = REST.phi;
    this.lift = REST.lift;
    this.angle = Math.random() * 360;
    this.rpm = 0;
    this.targetRpm = 0;
    this.speed = 33.33;
    this.follow = null;        // a groove radius the arm should track, or null
    this.pulsing = false;
    this.pulseOn = true;
    this.timeScale = 1;
    this.armToken = 0;
    this.last = performance.now();
    this.beat = 0.5;
    this.loaded = false;
    this.#draw();
    requestAnimationFrame((t) => this.#frame(t));
  }

  // ───────── Looks ─────────
  setFinish(finish) { (this.el.deck.closest('.stage') ?? this.el.deck).dataset.finish = finish; }

  setVinyl(style, color) {
    const r = this.el.record;
    r.dataset.vinyl = style;
    r.style.setProperty('--vinyl-tint', color || '#c2185b');
  }

  setLabel({ artist, title, side, company = '', color, ink }) {
    this.el.labelCompany.textContent = company;
    this.el.labelArtist.textContent = artist;
    this.el.labelTitle.textContent = title;
    this.el.labelSide.textContent = side;
    this.el.record.style.setProperty('--label', color);
    this.el.record.style.setProperty('--label-ink', ink);
  }

  /** A photo of the real label, or null for the drawn one. `style` places it (see labels.js). */
  setLabelPhoto(photo, style) {
    const img = this.el.labelPhoto;
    const label = img.parentElement;
    if (!photo) {
      img.hidden = true;
      img.removeAttribute('src');
      label.classList.remove('has-photo');
      return;
    }
    img.src = photo.url;
    Object.assign(img.style, style);
    img.hidden = false;
    label.classList.add('has-photo');
  }

  /** 12 for an LP, 7 for a 45. Set it before the record comes out of its sleeve. */
  setSize(size) {
    this.size = SIZES[size] ? String(size) : '12';
    this.el.record.dataset.size = this.size;
    this.el.sheen.dataset.size = this.size;
  }

  get sz() { return SIZES[this.size ?? '12']; }
  get rOuter() { return this.sz.outer; }

  /** Map how far through the record we are (0–1) to a groove radius. */
  radiusFor(p) { return lerp(this.sz.outer, this.sz.inner, clamp(p, 0, 1)); }

  /** Draw the shiny gaps between tracks, where each track starts (0–1 through the album). */
  setTrackGaps(fractions) {
    const rings = fractions.filter((p) => p > 0.005 && p < 0.995).map((p) => {
      const r = (this.radiusFor(p) / this.sz.r) * 100;
      return `radial-gradient(circle closest-side, transparent ${(r - 0.7).toFixed(2)}%, rgb(0 0 0 / 0.7) ${(r - 0.35).toFixed(2)}%, rgb(255 255 255 / 0.1) ${r.toFixed(2)}%, transparent ${(r + 0.45).toFixed(2)}%)`;
    });
    this.el.record.style.setProperty('--gaps', rings.join(', ') || 'none');
  }

  setSpeed(rpm) {
    this.speed = rpm;
    if (this.targetRpm) this.targetRpm = rpm;
  }

  /** Motor on or off. Resolves once the platter is (about) at speed or stopped. */
  async spin(on) {
    this.targetRpm = on ? this.speed : 0;
    this.el.led.classList.toggle('on', on);
    const start = performance.now();
    while (Math.abs(this.rpm - this.targetRpm) > 0.5 && performance.now() - start < 3000) await wait(50);
  }

  setPulse(active) { this.pulsing = active; }

  // ───────── Tone arm ─────────
  /** Animate the arm to an angle and lift (0 = down, 1 = up). */
  moveArm({ phi = this.phi, lift = this.lift }, ms) {
    const token = ++this.armToken;
    this.follow = null;
    const from = { phi: this.phi, lift: this.lift };
    ms *= this.#scale(0.25);
    if (ms <= 0) { this.phi = phi; this.lift = lift; return Promise.resolve(true); }
    const start = performance.now();
    return new Promise((resolve) => {
      const step = (now) => {
        if (token !== this.armToken) { resolve(false); return; }
        const t = clamp((now - start) / ms, 0, 1);
        const e = easeInOut(t);
        this.phi = lerp(from.phi, phi, e);
        this.lift = lerp(from.lift, lift, e);
        if (t < 1) requestAnimationFrame(step); else resolve(true);
      };
      requestAnimationFrame(step);
    });
  }

  get needleDown() { return this.lift < 0.05 && this.phi > 2; }

  /** Lift, swing over the groove at radius r, and lower. */
  async cueTo(r, { lower = true, onLand } = {}) {
    if (this.lift < 0.95 && !(await this.moveArm({ lift: 1 }, 260))) return false;
    const phi = phiForRadius(r);
    const dist = Math.abs(phi - this.phi);
    if (!(await this.moveArm({ phi }, 300 + dist * 18))) return false;
    if (!lower) return true;
    if (!(await this.moveArm({ lift: 0 }, 420))) return false;
    onLand?.();
    return true;
  }

  async raise() { return this.moveArm({ lift: 1 }, 260); }
  async lower() { return this.moveArm({ lift: 0 }, 420); }

  async park() {
    if (this.lift < 0.95 && this.phi > 1) await this.moveArm({ lift: 1 }, 260);
    await this.moveArm({ phi: REST.phi }, 350 + this.phi * 14);
    await this.moveArm({ lift: 0 }, 220);
  }

  /** While playing, track a groove radius (moves slowly with the music). */
  track(r) { this.follow = r; }

  get armAtRest() { return this.phi < 1; }
  runoutRadius() { return this.sz.runout; }

  // ───────── Record changing ─────────
  #scale(min = 0) { return reducedMotion.matches ? Math.min(this.timeScale, min) : this.timeScale; }

  #animate(el, frames, ms, easing = 'cubic-bezier(.45,.05,.25,1)') {
    const d = ms * this.#scale();
    if (d <= 0) return Promise.resolve();
    const anim = el.animate(frames, { duration: d, easing, fill: 'forwards' });
    // Never hang if the element goes away mid-flight.
    return Promise.race([anim.finished.catch(() => {}), wait(d + 250)]);
  }

  #makeFlyers(album) {
    const layer = this.el.flyLayer;
    layer.replaceChildren();
    const vinyl = this.el.record.cloneNode(true);
    vinyl.removeAttribute('id');
    vinyl.hidden = false;
    for (const n of vinyl.querySelectorAll('[id]')) n.removeAttribute('id');
    vinyl.className = 'record fly-vinyl';
    vinyl.style.cssText = this.el.record.style.cssText;
    // Spin only the label: a rotated record would slide out at an angle.
    vinyl.style.rotate = '0deg';
    vinyl.querySelector('.label').style.rotate = `${this.angle}deg`;
    const sleeve = document.createElement('div');
    sleeve.className = 'fly-sleeve';
    const img = document.createElement('img');
    img.src = album.cover;
    img.alt = '';
    sleeve.append(img);
    layer.append(vinyl, sleeve);
    return { vinyl, sleeve };
  }

  #place(el, rect) {
    Object.assign(el.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
  }

  #recordRect() {
    this.el.record.hidden = false;
    return this.el.record.getBoundingClientRect();
  }

  #sleeveRect(R) {
    const w = R.width * 1.04;
    return new DOMRect(R.left + R.width / 2 - w / 2, R.top + R.height / 2 - w / 2, w, w);
  }

  /**
   * Take the record out of its sleeve and put it on the platter.
   * @param {DOMRect|null} from  where the sleeve starts (the search result)
   * @param {() => DOMRect|null} sleeveHome  where the sleeve ends up (the now-playing cover)
   */
  async loadRecord(album, from, sleeveHome) {
    const R = this.#recordRect();
    this.el.record.classList.add('ghost');
    this.el.sheen.hidden = false;
    if (this.timeScale <= 0 || !from) {
      this.el.record.classList.remove('ghost');
      this.loaded = true;
      return;
    }
    const S = this.#sleeveRect(R);
    const { vinyl, sleeve } = this.#makeFlyers(album);
    this.#place(sleeve, S);
    this.#place(vinyl, R);
    vinyl.style.opacity = '0';
    const slide = R.width * 0.62;

    // 1. The sleeve flies over from the crate.
    await this.#animate(sleeve, [
      { transform: rectTransform(from, S), opacity: 0.9 },
      { transform: 'translateY(-4%) rotate(-4deg)', opacity: 1, offset: 0.7 },
      { transform: 'none', opacity: 1 },
    ], 700);
    // 2. The record slides out to the right.
    vinyl.style.opacity = '1';
    await this.#animate(vinyl, [
      { transform: 'none', boxShadow: '0 0 0 rgb(0 0 0 / 0)' },
      { transform: `translateX(${slide}px)`, boxShadow: '0 10px 24px -8px rgb(0 0 0 / 0.5)' },
    ], 850);
    // 3. The sleeve goes to lean under the deck, while the record lifts.
    const home = sleeveHome?.();
    const sleeveGone = this.#animate(sleeve, home
      ? [{ transform: 'none', opacity: 1 }, { transform: rectTransform(home, S), opacity: 1 }]
      : [{ transform: 'none', opacity: 1 }, { transform: 'translate(-30%, 40%) rotate(-12deg) scale(0.4)', opacity: 0 }], 700);
    await this.#animate(vinyl, [
      { transform: `translateX(${slide}px)` },
      { transform: `translateX(${slide}px) translateY(-6%) scale(1.07)`, boxShadow: '0 40px 50px -20px rgb(0 0 0 / 0.55)' },
    ], 380);
    // 4. Over to the platter...
    await this.#animate(vinyl, [
      { transform: `translateX(${slide}px) translateY(-6%) scale(1.07)`, boxShadow: '0 40px 50px -20px rgb(0 0 0 / 0.55)' },
      { transform: 'translateY(-6%) scale(1.07)', boxShadow: '0 40px 50px -20px rgb(0 0 0 / 0.55)' },
    ], 620);
    // 5. ...and drop it on the spindle.
    await this.#animate(vinyl, [
      { transform: 'translateY(-6%) scale(1.07)', boxShadow: '0 40px 50px -20px rgb(0 0 0 / 0.55)' },
      { transform: 'scale(0.995)', boxShadow: '0 2px 4px rgb(0 0 0 / 0.4)', offset: 0.85 },
      { transform: 'none', boxShadow: '0 2px 4px rgb(0 0 0 / 0.4)' },
    ], 330, 'cubic-bezier(.55,0,.9,.4)');
    await sleeveGone;
    this.el.record.classList.remove('ghost');
    this.el.flyLayer.replaceChildren();
    this.loaded = true;
  }

  /** Put the record back in its sleeve and away. */
  async unloadRecord(album, sleeveHome) {
    if (!this.loaded) return;
    this.loaded = false;
    const R = this.#recordRect();
    if (this.timeScale <= 0) {
      this.el.record.hidden = true;
      this.el.sheen.hidden = true;
      return;
    }
    const S = this.#sleeveRect(R);
    const { vinyl, sleeve } = this.#makeFlyers(album);
    this.#place(sleeve, S);
    this.#place(vinyl, R);
    this.el.record.classList.add('ghost');
    this.el.sheen.hidden = true;
    const slide = R.width * 0.62;
    const home = sleeveHome?.();
    sleeve.style.opacity = '0';

    await this.#animate(vinyl, [
      { transform: 'none' },
      { transform: 'translateY(-6%) scale(1.07)', boxShadow: '0 40px 50px -20px rgb(0 0 0 / 0.55)' },
    ], 360);
    const sleeveIn = this.#animate(sleeve, [
      { transform: home ? rectTransform(home, S) : 'translateY(30%) scale(0.5)', opacity: home ? 1 : 0 },
      { transform: 'none', opacity: 1 },
    ], 550);
    sleeve.style.opacity = '';
    await this.#animate(vinyl, [
      { transform: 'translateY(-6%) scale(1.07)', boxShadow: '0 40px 50px -20px rgb(0 0 0 / 0.55)' },
      { transform: `translateX(${slide}px)`, boxShadow: '0 10px 24px -8px rgb(0 0 0 / 0.5)' },
    ], 560);
    await sleeveIn;
    await this.#animate(vinyl, [{ transform: `translateX(${slide}px)` }, { transform: 'none' }], 600);
    vinyl.style.opacity = '0';
    await this.#animate(sleeve, [
      { transform: 'none', opacity: 1 },
      { transform: 'translate(40%, 55%) rotate(10deg) scale(0.35)', opacity: 0 },
    ], 500);
    this.el.flyLayer.replaceChildren();
    this.el.record.classList.remove('ghost');
    this.el.record.hidden = true;
  }

  // ───────── Frame loop ─────────
  #frame(now) {
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;

    // Motor: about a second to reach speed, a little longer to coast down.
    const accel = this.targetRpm > this.rpm ? 45 : 28;
    const diff = this.targetRpm - this.rpm;
    this.rpm += Math.sign(diff) * Math.min(Math.abs(diff), accel * dt);
    if (this.rpm > 0) this.angle = (this.angle + (this.rpm / 60) * 360 * dt) % 360;

    // The arm creeps along with the music.
    if (this.follow !== null) {
      const target = phiForRadius(this.follow);
      const k = Math.abs(target - this.phi) > 3 ? 0.08 : 0.25;
      this.phi += (target - this.phi) * Math.min(1, k * dt * 60);
    }

    this.#draw(dt);
    requestAnimationFrame((t) => this.#frame(t));
  }

  #draw(dt = 0) {
    const { record, strobe, arm, armShadow, cones } = this.el;
    record.style.rotate = `${this.angle}deg`;
    strobe.style.transform = `rotate(${this.angle}deg)`;
    const s = 1 + this.lift * 0.03;
    arm.style.transform = `rotate(${this.phi}deg) scale(${s})`;
    const off = 0.7 + this.lift * 2.2;
    armShadow.style.transform = `translate(${off}px, ${off * 1.2}px) rotate(${this.phi}deg)`;
    armShadow.style.opacity = String(0.32 - this.lift * 0.12);

    // Speakers: the real music when we can hear it (the demo records); Spotify's
    // audio is out of reach, so otherwise a lively stand-in groove.
    const active = this.pulsing && this.pulseOn && this.needleDown && this.rpm > 20;
    const levels = active ? this.levels?.() : null;
    if (levels) {
      for (const c of cones) {
        const big = c.dataset.size === 'woofer';
        c.style.transform = `scale(${1 + (big ? 0.06 * levels.low : 0.035 * levels.high)})`;
      }
    } else if (active) {
      this.beat += dt;
      const period = 60 / 116;
      const ph = (this.beat % period) / period;
      const kick = Math.exp(-ph * 9) + 0.45 * Math.exp(-(((ph + 0.5) % 1)) * 12);
      const wobble = (Math.sin(this.beat * 23) + Math.sin(this.beat * 37)) * 0.15;
      for (const c of cones) {
        const big = c.dataset.size === 'woofer';
        c.style.transform = `scale(${1 + (big ? 0.045 : 0.025) * (kick + wobble + Math.random() * 0.2)})`;
      }
    } else if (cones[0]?.style.transform) {
      for (const c of cones) c.style.transform = '';
    }
  }
}
