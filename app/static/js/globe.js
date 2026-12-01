/* ==========================================================================
   BBM LAB — 3D THREAT GLOBE (OBSIDIAN LIQUID GLASS EDITION)
   Fixes non-square canvas clipping, calibrates camera frustum & arc lift,
   and renders crisp anti-aliased Natural Earth continent telemetry.
   ========================================================================== */
(() => {
  'use strict';

  function bootGlobe() {
    const mount = document.getElementById('globe-container');
    if (!mount || !window.THREE) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    function ll2vec(lat, lng, r = 1) {
      const phi = ((90 - lat) * Math.PI) / 180;
      const theta = ((lng + 180) * Math.PI) / 180;
      return new THREE.Vector3(
        -Math.sin(phi) * Math.cos(theta) * r,
        Math.cos(phi) * r,
        Math.sin(phi) * Math.sin(theta) * r
      );
    }

    async function loadThreats() {
      try {
        const r = await fetch('/api/threats', { cache: 'no-store' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const j = await r.json();
        const list = Array.isArray(j) ? j : j.attacks || j.threats || [];
        const norm = list
          .map((a) => ({
            lat: typeof a.lat === 'number' ? a.lat : parseFloat(a.lat),
            lng:
              typeof a.lng === 'number'
                ? a.lng
                : typeof a.lon === 'number'
                ? a.lon
                : parseFloat(a.lon ?? a.lng),
            country: a.country || a.name || '',
            count: a.count || a.hits || 1
          }))
          .filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lng));
        if (norm.length) return norm;
      } catch (_) {}

      return [
        { lat: 38.9072, lng: -77.0369, country: 'United States', count: 310 },
        { lat: 39.9042, lng: 116.4074, country: 'China', count: 245 },
        { lat: 28.6139, lng: 77.2090, country: 'India', count: 210 },
        { lat: 55.7558, lng: 37.6173, country: 'Russia', count: 180 },
        { lat: -23.5505, lng: -46.6333, country: 'Brazil', count: 140 },
        { lat: 35.6895, lng: 139.6917, country: 'Japan', count: 125 },
        { lat: 1.3521, lng: 103.8198, country: 'Singapore', count: 92 },
        { lat: 48.8566, lng: 2.3522, country: 'France', count: 88 },
        { lat: -33.8688, lng: 151.2093, country: 'Australia', count: 75 },
        { lat: -34.6037, lng: -58.3816, country: 'Argentina', count: 65 }
      ];
    }

    function loadMaskCanvas() {
      return new Promise((resolve) => {
        const img = new Image();
        img.src = '/static/img/earth-mask.png';
        img.onload = () => {
          const c = document.createElement('canvas');
          c.width = 1024;
          c.height = 512;
          const ctx = c.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(img, 0, 0, c.width, c.height);
          resolve(ctx.getImageData(0, 0, c.width, c.height));
        };
        img.onerror = () => resolve(null);
      });
    }

    function isLandAt(mask, lat, lng) {
      if (!mask) {
        const x = Math.sin(((lng + 180) * Math.PI) / 180);
        const y = Math.cos(((90 - lat) * Math.PI) / 180);
        const z = Math.cos(((lng + 180) * Math.PI) / 180);
        const n = Math.sin(x * 3.1) * Math.cos(y * 2.3) + Math.sin(z * 2.8 + 1.3) * Math.cos(x * 3.7);
        return n > 0.55;
      }
      const u = (lng + 180) / 360;
      const v = (90 - lat) / 180;
      const W = mask.width;
      const H = mask.height;
      const cx = Math.min(W - 1, Math.max(0, Math.floor(u * W)));
      const cy = Math.min(H - 1, Math.max(0, Math.floor(v * H)));
      const T = 6;
      for (let dy = -2; dy <= 2; dy++) {
        const py = Math.min(H - 1, Math.max(0, cy + dy));
        for (let dx = -2; dx <= 2; dx++) {
          const px = Math.min(W - 1, Math.max(0, cx + dx));
          if (mask.data[(py * W + px) * 4] > T) return true;
        }
      }
      return false;
    }

    function glowTexture() {
      const size = 96;
      const c = document.createElement('canvas');
      c.width = size;
      c.height = size;
      const ctx = c.getContext('2d');
      const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      g.addColorStop(0.0, 'rgba(255,255,255,0.95)');
      g.addColorStop(0.28, 'rgba(255,255,255,0.42)');
      g.addColorStop(0.62, 'rgba(255,255,255,0.08)');
      g.addColorStop(1.0, 'rgba(255,255,255,0.0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
      const tex = new THREE.CanvasTexture(c);
      tex.minFilter = THREE.LinearFilter;
      return tex;
    }

    function buildContinents(mask) {
      const N = 175000;
      const positions = [];
      for (let i = 0; i < N; i++) {
        const phi = Math.acos(1 - (2 * (i + 0.5)) / N);
        const theta = Math.PI * (1 + Math.sqrt(5)) * i;
        const x = -Math.sin(phi) * Math.cos(theta);
        const y = Math.cos(phi);
        const z = Math.sin(phi) * Math.sin(theta);
        const lat = 90 - (phi * 180) / Math.PI;
        const lng = ((((theta * 180) / Math.PI - 180) % 360) + 540) % 360 - 180;
        if (isLandAt(mask, lat, lng)) {
          positions.push(x * 1.002, y * 1.002, z * 1.002);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Color('#A3E635') },
          uPointScale: { value: 2.65 * dpr }
        },
        vertexShader: `
          uniform float uPointScale;
          varying float vAlpha;
          void main() {
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vAlpha = clamp(-mv.z * 0.62 + 0.34, 0.0, 0.92);
            gl_Position = projectionMatrix * mv;
            gl_PointSize = uPointScale * (1.85 / -mv.z);
          }
        `,
        fragmentShader: `
          uniform vec3 uColor;
          varying float vAlpha;
          void main() {
            vec2 c = gl_PointCoord - 0.5;
            float d = length(c);
            if (d > 0.5) discard;
            float edge = smoothstep(0.5, 0.28, d);
            gl_FragColor = vec4(uColor, vAlpha * edge);
          }
        `,
        transparent: true,
        depthWrite: false
      });
      return new THREE.Points(geo, mat);
    }

    async function init() {
      const GLOW_TEX = glowTexture();
      const threats = await loadThreats();
      threats.sort((a, b) => (b.count || 0) - (a.count || 0));
      const total = threats.reduce((s, t) => s + (t.count || 0), 0);

      const gbCountries = document.getElementById('gb-countries');
      const gbAttacks = document.getElementById('gb-attacks');
      const gbTop = document.getElementById('gb-top');
      const gbTotal = document.getElementById('gb-total');

      if (gbCountries) gbCountries.textContent = String(threats.length);
      if (gbAttacks) gbAttacks.textContent = total.toLocaleString();
      if (gbTop && threats[0]) {
        const shortCountry = threats[0].country === 'United States' ? 'US' : threats[0].country;
        gbTop.textContent = `${shortCountry} · ${threats[0].count}`;
      }
      if (gbTotal) gbTotal.textContent = total.toLocaleString();

      const HQ = { lat: 50.11, lng: 8.68 };
      const hqVec = ll2vec(HQ.lat, HQ.lng);

      const initW = mount.clientWidth || 480;
      const initH = mount.clientHeight || 340;

      const scene = new THREE.Scene();
      // Calibrated FOV + camera Z so sphere + Fresnel rim + elevated Bezier arcs never clip
      const camera = new THREE.PerspectiveCamera(38, initW / initH, 0.1, 100);
      camera.position.set(0, 0, 3.72);

      const renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance'
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(initW, initH, false);
      mount.innerHTML = '';
      mount.appendChild(renderer.domElement);

      // Deep Obsidian Sphere Core (writes depth to cleanly occlude back-facing arcs)
      const core = new THREE.Mesh(
        new THREE.SphereGeometry(0.996, 64, 64),
        new THREE.MeshBasicMaterial({ color: 0x070d0a })
      );
      scene.add(core);

      // Restrained Tactical Fresnel Atmosphere (Zero Blown-Out Neon)
      const atmo = new THREE.Mesh(
        new THREE.SphereGeometry(1.055, 64, 64),
        new THREE.ShaderMaterial({
          vertexShader: `
            varying vec3 vNormal;
            void main() {
              vNormal = normalize(normalMatrix * normal);
              gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }
          `,
          fragmentShader: `
            varying vec3 vNormal;
            uniform vec3 uColor;
            void main() {
              float rim = pow(max(0.0, 0.68 - dot(vNormal, vec3(0.0, 0.0, 1.0))), 3.4);
              gl_FragColor = vec4(uColor, rim * 0.65);
            }
          `,
          uniforms: { uColor: { value: new THREE.Color('#4ADE80') } },
          blending: THREE.AdditiveBlending,
          side: THREE.BackSide,
          transparent: true,
          depthWrite: false
        })
      );
      scene.add(atmo);

      // Fine Graticule Grid (Meridians & Parallels)
      const wire = new THREE.Group();
      const wireMat = new THREE.LineBasicMaterial({
        color: 0xa3e635,
        transparent: true,
        opacity: 0.09
      });
      for (let lon = -180; lon < 180; lon += 20) {
        const pts = [];
        for (let lat = -90; lat <= 90; lat += 4) pts.push(ll2vec(lat, lon));
        wire.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), wireMat));
      }
      for (let lat = -60; lat <= 60; lat += 20) {
        const pts = [];
        for (let lon = -180; lon <= 180; lon += 4) pts.push(ll2vec(lat, lon));
        wire.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), wireMat));
      }
      // Subtle Equator Hairline
      {
        const eqPts = [];
        for (let lon = -180; lon <= 180; lon += 2) eqPts.push(ll2vec(0, lon));
        wire.add(
          new THREE.Line(
            new THREE.BufferGeometry().setFromPoints(eqPts),
            new THREE.LineBasicMaterial({ color: 0xa3e635, transparent: true, opacity: 0.22 })
          )
        );
      }
      scene.add(wire);

      // Natural Earth Continent Point Cloud
      const mask = await loadMaskCanvas();
      const continents = buildContinents(mask);
      scene.add(continents);

      // HQ Node Marker (Frankfurt)
      const hqGroup = new THREE.Group();
      const hqPos = hqVec.clone().multiplyScalar(1.012);

      const hqCore = new THREE.Mesh(
        new THREE.SphereGeometry(0.018, 16, 16),
        new THREE.MeshBasicMaterial({ color: 0xa3e635 })
      );
      hqCore.position.copy(hqPos);
      hqGroup.add(hqCore);

      const hqGlow = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: GLOW_TEX,
          color: 0xa3e635,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          transparent: true,
          opacity: 0.75
        })
      );
      hqGlow.position.copy(hqPos);
      hqGlow.scale.setScalar(0.14);
      hqGroup.add(hqGlow);

      const hqRipples = [];
      for (let i = 0; i < 2; i++) {
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(0.02, 0.025, 40),
          new THREE.MeshBasicMaterial({
            color: 0xa3e635,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0,
            depthWrite: false
          })
        );
        ring.position.copy(hqPos);
        ring.lookAt(0, 0, 0);
        ring.userData = { t: i * 0.5 };
        hqGroup.add(ring);
        hqRipples.push(ring);
      }
      scene.add(hqGroup);

      // Threat Origin Markers & Vector Arcs
      const markerGroup = new THREE.Group();
      const arcGroup = new THREE.Group();
      const packets = [];
      scene.add(markerGroup, arcGroup);

      threats.forEach((t, idx) => {
        const origin = ll2vec(t.lat, t.lng);
        const pos = origin.clone().multiplyScalar(1.01);
        const sev = t.count > 200 ? 'high' : t.count > 100 ? 'med' : 'low';
        const color = sev === 'high' ? 0xf87171 : sev === 'med' ? 0xfbbf24 : 0x4ade80;

        const dot = new THREE.Mesh(
          new THREE.SphereGeometry(0.012, 12, 12),
          new THREE.MeshBasicMaterial({ color })
        );
        dot.position.copy(pos);
        dot.userData = { kind: 'dot', phase: Math.random() * Math.PI * 2 };
        markerGroup.add(dot);

        const glowBase = 0.085 + (sev === 'high' ? 0.035 : sev === 'med' ? 0.02 : 0);
        const glow = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: GLOW_TEX,
            color,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            transparent: true,
            opacity: 0.65
          })
        );
        glow.position.copy(pos);
        glow.scale.setScalar(glowBase);
        glow.userData = { kind: 'glow', phase: Math.random() * Math.PI * 2, baseScale: glowBase };
        markerGroup.add(glow);

        const ripple = new THREE.Mesh(
          new THREE.RingGeometry(0.015, 0.019, 32),
          new THREE.MeshBasicMaterial({
            color,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0,
            depthWrite: false
          })
        );
        ripple.position.copy(origin.clone().multiplyScalar(1.011));
        ripple.lookAt(0, 0, 0);
        ripple.userData = { kind: 'ripple', t: (idx % 6) / 6 };
        markerGroup.add(ripple);

        // Controlled Great-Circle Arc Lift (stays cleanly inside camera frustum)
        const mid = origin.clone().add(hqVec).multiplyScalar(0.5);
        const lift = 1.22 + Math.min(0.26, origin.distanceTo(hqVec) * 0.12);
        mid.normalize().multiplyScalar(lift);
        const curve = new THREE.QuadraticBezierCurve3(
          origin.clone().multiplyScalar(1.004),
          mid,
          hqVec.clone().multiplyScalar(1.004)
        );
        const arcGeo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(56));
        const arcLine = new THREE.Line(
          arcGeo,
          new THREE.LineBasicMaterial({
            color: 0x4ade80,
            transparent: true,
            opacity: 0.30
          })
        );
        arcLine.userData = { phase: Math.random() * Math.PI * 2 };
        arcGroup.add(arcLine);

        // Packet Pulse along Vector Arc
        const pktGroup = new THREE.Group();
        const pktCore = new THREE.Mesh(
          new THREE.SphereGeometry(0.009, 8, 8),
          new THREE.MeshBasicMaterial({ color: 0xa3e635 })
        );
        const pktGlow = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: GLOW_TEX,
            color: 0x4ade80,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            transparent: true,
            opacity: 0.75
          })
        );
        pktGlow.scale.setScalar(0.065);
        pktGroup.add(pktCore, pktGlow);
        pktGroup.userData = {
          curve,
          glowMat: pktGlow.material,
          t: Math.random(),
          speed: 0.0035 + Math.random() * 0.0035
        };
        arcGroup.add(pktGroup);
        packets.push(pktGroup);
      });

      // Drag-to-Rotate Interaction
      let dragging = false;
      let lastX = 0;
      let lastY = 0;
      let targetY = -0.35;
      let targetX = 0.16;
      let rotY = -0.35;
      let rotX = 0.16;
      let autoRot = !reducedMotion;

      mount.addEventListener('pointerdown', (e) => {
        dragging = true;
        lastX = e.clientX;
        lastY = e.clientY;
        autoRot = false;
        try { mount.setPointerCapture(e.pointerId); } catch (_) {}
      });
      mount.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        targetY += (e.clientX - lastX) * 0.005;
        targetX += (e.clientY - lastY) * 0.005;
        targetX = Math.max(-0.85, Math.min(0.85, targetX));
        lastX = e.clientX;
        lastY = e.clientY;
      });
      mount.addEventListener('pointerup', () => {
        dragging = false;
        setTimeout(() => { autoRot = !reducedMotion; }, 2800);
      });
      mount.addEventListener('pointerleave', () => {
        dragging = false;
      });

      // True Width × Height Aspect-Ratio Resize (Fixes Vertical Overflow/Clipping)
      function resize() {
        const w = mount.clientWidth;
        const h = mount.clientHeight;
        if (!w || !h) return;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        // Dynamically widen Z if viewport is narrow so horizontal edges never clip either
        camera.position.z = camera.aspect < 1 ? 3.72 / Math.max(0.76, camera.aspect) : 3.72;
        camera.updateProjectionMatrix();
      }
      resize();
      window.addEventListener('resize', resize);
      if ('ResizeObserver' in window) {
        new ResizeObserver(resize).observe(mount);
      }

      // Pause WebGL loop when offscreen to save GPU cycles
      let isVisible = true;
      if ('IntersectionObserver' in window) {
        new IntersectionObserver(
          (entries) => { isVisible = entries[0].isIntersecting; },
          { threshold: 0.01 }
        ).observe(mount);
      }

      const clock = new THREE.Clock();
      function tick() {
        requestAnimationFrame(tick);
        if (!isVisible) return;

        const dt = Math.min(clock.getDelta(), 0.05);
        const t = clock.elapsedTime;

        if (autoRot) targetY += dt * 0.11;
        rotY += (targetY - rotY) * 0.08;
        rotX += (targetX - rotX) * 0.08;

        [core, wire, continents, hqGroup, markerGroup, arcGroup].forEach((obj) => {
          obj.rotation.y = rotY;
          obj.rotation.x = rotX;
        });

        if (!reducedMotion) {
          markerGroup.children.forEach((m) => {
            const k = m.userData.kind;
            if (k === 'dot') {
              m.scale.setScalar(1 + 0.22 * Math.sin(t * 2.4 + m.userData.phase));
            } else if (k === 'glow') {
              const p = (Math.sin(t * 2.1 + m.userData.phase) + 1) / 2;
              m.material.opacity = 0.45 + 0.35 * p;
              m.scale.setScalar((m.userData.baseScale || 0.09) * (1 + 0.28 * p));
            } else if (k === 'ripple') {
              m.userData.t = (m.userData.t + dt * 0.5) % 1;
              const p = m.userData.t;
              m.scale.setScalar(1 + p * 2.0);
              m.material.opacity = (1 - p) * 0.6;
            }
          });

          arcGroup.children.forEach((obj) => {
            if (obj.type === 'Line') {
              obj.material.opacity = 0.20 + 0.22 * ((Math.sin(t * 1.8 + (obj.userData.phase || 0)) + 1) / 2);
            }
          });

          packets.forEach((sp) => {
            sp.userData.t += sp.userData.speed;
            if (sp.userData.t > 1) sp.userData.t = 0;
            sp.position.copy(sp.userData.curve.getPoint(sp.userData.t));
            const near = 1 - Math.abs(sp.userData.t - 0.5) * 2;
            if (sp.userData.glowMat) sp.userData.glowMat.opacity = 0.25 + near * 0.7;
          });

          hqCore.scale.setScalar(1 + 0.15 * Math.sin(t * 2));
          hqGlow.material.opacity = 0.6 + 0.2 * Math.sin(t * 2 + 0.3);
          hqRipples.forEach((r) => {
            r.userData.t = (r.userData.t + dt * 0.42) % 1;
            const p = r.userData.t;
            r.scale.setScalar(1 + p * 2.3);
            r.material.opacity = (1 - p) * 0.75;
          });
        }

        renderer.render(scene, camera);
      }

      tick();
    }

    init();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootGlobe);
  } else {
    bootGlobe();
  }
})();
