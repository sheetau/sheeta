(() => {
  if (!window.Matter) return;

  const { Bodies, Body, Composite, Constraint, Engine, Vector } = Matter;
  const layer = document.querySelector(".previews");
  const sources = [...layer.querySelectorAll("image")];
  const header = document.querySelector("header");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const active = new Map();
  const step = 1000 / 180;
  const segments = 12;

  function between(min, max) {
    return min + Math.random() * (max - min);
  }

  function add(parent, tag, before = null) {
    const node = document.createElementNS(layer.namespaceURI, tag);
    parent.insertBefore(node, before);
    return node;
  }

  // The rope and the card have their own world, separate from the logo collisions.
  function suspend(anchor, distance, width, height, gravity) {
    const engine = Engine.create({ gravity: { y: gravity }, constraintIterations: 10 });
    // Account for the stretch under the card's weight at rest.
    const frequency = between(0.045, 0.056);
    const length = distance - gravity * engine.gravity.scale / frequency ** 2;
    const options = { collisionFilter: { mask: 0 }, frictionAir: between(0.035, 0.046) };
    const direction = Math.random() < 0.5 ? -1 : 1;
    const spread = Math.min(length, width / 2);
    const start = { x: anchor.x + spread * between(-0.15, 0.15), y: -height - width * 0.08 };
    const card = Bodies.rectangle(start.x, start.y + height / 2, width, height, options);
    Body.setMass(card, 6);
    Composite.add(engine.world, card);

    // Fold a full-length rope between the fixed anchor and the offscreen card.
    const span = Vector.sub(start, anchor);
    const slack = Math.sqrt(Math.max(0, length ** 2 - Vector.magnitudeSquared(span)));
    const bend = Vector.mult(Vector.perp(Vector.normalise(span)), direction * slack / 2);
    const nodes = [];
    for (let i = 1; i <= segments; i++) {
      const t = i / segments;
      const offset = Vector.mult(bend, 1 - Math.abs(2 * t - 1));
      const pos = Vector.add(Vector.add(anchor, Vector.mult(span, t)), offset);
      const last = i === segments;
      const end = last ? card : Bodies.circle(pos.x, pos.y, 2, options);
      const joint = Constraint.create({
        bodyA: nodes.at(-1),
        pointA: i === 1 ? anchor : { x: 0, y: 0 },
        bodyB: end,
        pointB: { x: 0, y: last ? -height / 2 : 0 },
        length: length / segments,
        stiffness: 1,
        damping: 0.08,
      });
      Composite.add(engine.world, joint);
      if (!last) {
        // Let ripples along the light cord settle faster than the card swings.
        end.frictionAir = 0.09;
        Body.setMass(end, 0.02);
        Composite.add(engine.world, end);
        nodes.push(end);
      }
    }
    Body.setAngle(card, between(-0.14, 0.14));
    Body.setAngularVelocity(card, between(-0.004, 0.004));
    Body.setVelocity(card, {
      x: spread * between(-0.004, 0.004),
      y: height * between(0.03, 0.07),
    });

    // The light links shape the slack. Once taut, the rope behaves like a
    // damped spring that can only pull, acting at the card's top edge.
    const damping = between(0.16, 0.24);
    const pin = () => Vector.add(card.position, Vector.rotate({ x: 0, y: -height / 2 }, card.angle));
    function advance() {
      const point = pin();
      const span = Vector.sub(point, anchor);
      const stretch = Vector.magnitude(span) - length;
      if (stretch > 0) {
        const axis = Vector.normalise(span);
        const tangent = Vector.perp(Vector.sub(point, card.position));
        const velocity = Vector.add(card.velocity, Vector.mult(tangent, card.angularVelocity));
        // Matter reports velocity per 60 Hz frame. The spring uses milliseconds.
        const speed = Vector.dot(velocity, axis) * 60 / 1000;
        const pull = frequency ** 2 * stretch + 2 * damping * frequency * speed;
        Body.applyForce(card, point, Vector.mult(axis, -card.mass * Math.max(0, pull)));
      }
      Engine.update(engine, step);
      // A returning card can settle just short of the nominal resting position.
      return span.y > 0 && stretch > 0 && card.velocity.y <= 0.05;
    }
    return { advance, card, nodes, pin };
  }

  function show(source) {
    // SVG paints later projects in front, regardless of hover order.
    const next = sources.slice(sources.indexOf(source) + 1).find(item => active.has(item));
    const group = add(layer, "g", active.get(next)?.group);
    const image = add(group, "use");
    image.setAttribute("href", "#" + source.id);
    const rope = add(group, "path");
    let hovered = true;
    let frame;
    let wake;

    function remove() {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", drop);
      reduced.removeEventListener("change", drop);
      active.delete(source);
      group.remove();
    }

    function setHovered(value) {
      hovered = value;
      if (!reduced.matches) wake();
      else if (!hovered) remove();
    }

    function drop() {
      if (!hovered) return remove();
      cancelAnimationFrame(frame);
      const { width: vw, height: vh } = layer.getBoundingClientRect();
      const w = source.width.baseVal.value;
      const h = source.height.baseVal.value;
      // Rest in the gap below the name and cover the wrapped introduction.
      const intro = header.getBoundingClientRect();
      const nameBottom = header.querySelector("h1").getBoundingClientRect().bottom;
      const textTop = header.querySelector("p").getBoundingClientRect().top;
      const rest = { x: vw / 2, y: Math.max(0, (nameBottom + textTop) / 2) };
      const preferred = Math.min(vw * 0.86 / w, vh * 0.345 / h, 680 / w);
      const scale = Math.max(preferred, (intro.width + 24) / w, (intro.bottom - rest.y + 8) / h);
      const width = w * scale;
      const height = h * scale;
      // Leave enough slack for the entire image to start above the viewport.
      const anchor = { x: rest.x, y: Math.min(-vh * 0.065, (rest.y - height) / 2 - height * 0.24) };

      function draw(pin, angle, nodes) {
        // Round each joint through the midpoints of its two neighboring links.
        let d = `M${anchor.x} ${anchor.y}`;
        nodes.forEach(({ position: p }, i) => {
          const next = nodes[i + 1]?.position || pin;
          d += ` Q${p.x} ${p.y} ${(p.x + next.x) / 2} ${(p.y + next.y) / 2}`;
        });
        rope.setAttribute("d", d + ` L${pin.x} ${pin.y}`);
        image.setAttribute("transform",
          `translate(${pin.x} ${pin.y}) rotate(${angle * 180 / Math.PI}) scale(${scale}) translate(${-w / 2} 0)`);
      }

      if (reduced.matches) return draw(rest, 0, []);
      const { advance, card, nodes, pin } = suspend(anchor, rest.y - anchor.y, width, height, vh * 0.014);
      const top = anchor.y;
      let caught = false;
      let liftTime = 0;
      let age = 0;
      let previous = performance.now();
      let elapsed = 0;
      function tick(now) {
        elapsed += Math.min(now - previous, 50);
        previous = now;
        while (elapsed >= step) {
          // Even a brief hover completes its fall. Pull the anchor up on
          // the first rebound so the card keeps its momentum and rotation.
          if (!hovered && caught) {
            liftTime += step;
          } else if (liftTime > 0) {
            // Feed the same cord back out. Brake only the upward travel,
            // preserving the card's position, swing and spin.
            liftTime = Math.max(0, liftTime - step);
            if (card.velocity.y < 0) {
              Body.setVelocity(card, { x: card.velocity.x, y: card.velocity.y * 0.35 });
            }
          }
          anchor.y = top - vh * (liftTime / 210) ** 2;
          const supported = advance();
          if (liftTime === 0 && supported) caught = true;
          age += step;
          elapsed -= step;
        }
        if (!hovered && caught && card.bounds.max.y < 0 && nodes.every(node => node.position.y < 0)) {
          return remove();
        }
        draw(pin(), card.angle, nodes);
        frame = !hovered || age < 4000 ? requestAnimationFrame(tick) : null;
      }
      wake = () => {
        if (hovered && liftTime > 0) {
          caught = false;
          age = 0;
        }
        if (frame === null) {
          previous = performance.now();
          frame = requestAnimationFrame(tick);
        }
      };
      tick(previous);
    }

    active.set(source, { group, setHovered });
    drop();
    window.addEventListener("resize", drop);
    reduced.addEventListener("change", drop);
  }

  for (const link of document.querySelectorAll("main a")) {
    const project = link.pathname.split("/").filter(Boolean).at(-1)?.toLowerCase();
    const source = document.getElementById("preview-" + project);
    if (!source) continue;
    link.addEventListener("pointerenter", event => {
      if (event.pointerType === "touch") return;
      if (active.has(source)) active.get(source).setHovered(true);
      else show(source);
    });
    link.addEventListener("pointerleave", event => {
      if (event.pointerType !== "touch") active.get(source)?.setHovered(false);
    });
  }
})();
