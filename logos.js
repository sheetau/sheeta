(() => {
  if (!window.Matter) return;

  const { Bodies, Body, Composite, Engine, Sleeping, Vector, Vertices } = Matter;
  const section = document.querySelector("section");
  const logos = [...section.querySelectorAll(".logo")];
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const engine = Engine.create({ enableSleeping: true, gravity: { y: 1.6 } });
  // Small steps keep the thin strokes from skipping through each other.
  const step = 1000 / 300;
  let pieces = [];
  let drag;
  let frame;
  let previous;
  let elapsed = 0;

  function wall(x, y, width, height) {
    return Bodies.rectangle(x + width / 2, y + height / 2, width, height, { isStatic: true });
  }

  // A range locates each glyph after wrapping. Canvas metrics trim the line
  // box to its ink, so ascenders, descenders and punctuation have their own edges.
  function textWalls(origin) {
    const walls = [];
    const context = document.createElement("canvas").getContext("2d");
    const range = document.createRange();
    const walker = document.createTreeWalker(document.querySelector("main"), NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      if (!node.data.trim()) continue;
      const style = getComputedStyle(node.parentElement);
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      for (const { 0: glyph, index } of node.data.matchAll(/\S/gu)) {
        range.setStart(node, index);
        range.setEnd(node, index + glyph.length);
        const rect = range.getBoundingClientRect();
        const ink = context.measureText(glyph);
        const baseline = rect.top - origin.top + ink.fontBoundingBoxAscent;
        walls.push(wall(
          rect.left - origin.left - ink.actualBoundingBoxLeft,
          baseline - ink.actualBoundingBoxAscent,
          ink.actualBoundingBoxLeft + ink.actualBoundingBoxRight,
          ink.actualBoundingBoxAscent + ink.actualBoundingBoxDescent,
        ));
      }
    }
    return walls;
  }

  // Convex parts in SVG coordinates leave the cutouts open for collisions.
  function outlines(image) {
    if (image.classList.contains("towavue")) {
      return { width: 17.42, paths: [
        [[0.08, 0.7], [0.78, 0], [7.19, 6.42], [6.49, 7.12]],
        [[10.31, 6.42], [16.72, 0], [17.42, 0.7], [11.01, 7.12]],
        [[0, 16.72], [6.42, 10.31], [7.12, 11.01], [0.7, 17.42]],
      ] };
    }
    if (image.classList.contains("monapad")) {
      const paths = [
        [[0, 3], [2, 3], [2, 16.26], [0, 16.26]],
        [[3.71, 2.3], [5.12, 0.89], [8.03, 3.8], [6.62, 5.21]],
        [[6.16, 11.5], [16.78, 0.89], [18.19, 2.3], [6.16, 14.33]],
        [[10.95, 9.54], [12.36, 8.13], [18.19, 13.96], [16.78, 15.37]],
        [[19.9, 3], [21.9, 3], [21.9, 13.26], [19.9, 13.26]],
      ];
      // Each bend joins the straight strokes with concentric arcs.
      for (const [x, y, start] of [[3, 3, 8], [18.9, 3, 10], [18.9, 13.26, 0]]) {
        const point = (i, r) => [x + r * Math.cos(i * Math.PI / 8), y + r * Math.sin(i * Math.PI / 8)];
        for (let i = start; i < start + 6; i++) {
          paths.push([point(i, 1), point(i, 3), point(i + 1, 3), point(i + 1, 1)]);
        }
      }
      return { width: 21.9, height: 16.26, paths };
    }
    if (image.classList.contains("pfp-cropper")) {
      const edge = [[43, 0], [42.88, 10.97], [41.9, 20.77], [39.94, 27.63], [35.07, 35.07],
        [27.63, 39.94], [20.77, 41.9], [10.97, 42.88]];
      const points = edge.flatMap(([x, y]) => [[x, y], [-y, x], [-x, -y], [y, -x]]);
      return { width: 86, paths: [points.map(([x, y]) => [43 + x, 43 + y])] };
    }
    const left = [
      [[8, 0], [2.14, 0], [0, 2.14], [1.07, 4.01]],
      [[0, 2.14], [1.07, 4.01], [1.07, 12.01], [0, 13.86]],
      [[0, 13.86], [1.07, 12.01], [8, 16], [2.14, 16]],
    ];
    return { width: 16, paths: [...left, ...left.map(path => path.map(([x, y]) => [16 - x, y]))] };
  }

  function makePiece(image, x, y) {
    const { width, height = width, paths } = outlines(image);
    const scale = image.offsetWidth / width;
    const inset = (image.offsetHeight - height * scale) / 2;
    const parts = paths.map(path => {
      const vertices = Vertices.clockwiseSort(path.map(([x, y]) => ({ x: x * scale, y: y * scale + inset })));
      return Body.create({ position: Vertices.centre(vertices), vertices });
    });
    const body = Body.create({ parts, restitution: 0.34, friction: 0.45 });
    const center = { ...body.position };
    // Include each stroke's distance from the shared center of mass.
    const inertia = parts.reduce((sum, part) =>
      sum + part.mass * Vector.magnitudeSquared(Vector.sub(part.position, center)), 0);
    Body.setInertia(body, body.inertia + inertia);
    image.style.transformOrigin = `${center.x}px ${center.y}px`;
    Body.setPosition(body, { x, y });
    Body.setAngle(body, (Math.random() - 0.5) * 0.65);
    return { image, body, center };
  }

  function layout() {
    cancelAnimationFrame(frame);
    frame = drag = null;
    Composite.clear(engine.world);
    Engine.clear(engine);
    section.classList.toggle("playing", !reduced.matches);
    for (const image of logos) image.removeAttribute("style");
    if (reduced.matches) return;

    const origin = section.getBoundingClientRect();
    const page = document.body.getBoundingClientRect();
    const left = page.left - origin.left;
    const top = page.top - origin.top;
    const { width, height } = page;
    Composite.add(engine.world, [
      wall(left - 32, top, 40, height),
      wall(left + width - 8, top, 40, height),
      wall(left, top - 32, width, 40),
      wall(left, top + height - 8, width, 40),
      ...textWalls(origin),
    ]);

    const gap = origin.top - document.querySelector("header").getBoundingClientRect().bottom;
    // Start beside the heading when the gap is too short for a rotated logo.
    const firstX = gap < 28 ? 92 : 30;
    const spacing = Math.min(64, (origin.width - firstX - 30) / (logos.length - 1));
    pieces = logos.map((image, i) => makePiece(image, firstX + spacing * i, 16 - gap));
    Composite.add(engine.world, pieces.map(piece => piece.body));
    render();
    play();
  }

  function render() {
    for (const { image, body, center } of pieces) {
      const x = body.position.x - center.x;
      const y = body.position.y - center.y;
      image.style.transform = `translate(${x}px, ${y}px) rotate(${body.angle}rad)`;
    }
  }

  // Pull toward the pointer by velocity so even a fast throw meets the text.
  function pull() {
    const { body, target, grip } = drag;
    const arm = Vector.rotate(grip, body.angle);
    const delta = Vector.sub(target, Vector.add(body.position, arm));
    const velocity = Vector.mult(delta, Math.min(0.45, 16 / Vector.magnitude(delta)));
    const correction = Vector.sub(velocity, body.velocity);
    // Limit the pull against a surface, even when the pointer is far beyond it.
    const impulse = Vector.mult(correction, Math.min(0.38, 1.2 / Vector.magnitude(correction)));
    const spin = Vector.cross(arm, impulse) * body.mass / body.inertia;
    Sleeping.set(body, false);
    Body.setVelocity(body, Vector.add(body.velocity, impulse));
    Body.setAngularVelocity(body, body.angularVelocity * 0.94 + spin * 0.3);
    drag.last = target;
  }

  function tick(now) {
    elapsed += Math.min(now - previous, 50);
    previous = now;
    while (elapsed >= step) {
      if (drag) pull();
      Engine.update(engine, step);
      elapsed -= step;
    }
    render();
    frame = drag || pieces.some(piece => !piece.body.isSleeping)
      ? requestAnimationFrame(tick) : null;
  }

  function play() {
    if (frame) return;
    previous = performance.now();
    elapsed = 0;
    frame = requestAnimationFrame(tick);
  }

  function pointerPosition(event) {
    const origin = section.getBoundingClientRect();
    return { x: event.clientX - origin.left, y: event.clientY - origin.top };
  }

  for (const [index, image] of logos.entries()) {
    let blockClick = false;
    image.addEventListener("pointerdown", event => {
      blockClick = false;
      if (reduced.matches || drag || !pieces.length || event.button !== 0) return;
      event.preventDefault();
      image.setPointerCapture(event.pointerId);
      const { body } = pieces[index];
      const target = pointerPosition(event);
      const grip = Vector.rotate(Vector.sub(target, body.position), -body.angle);
      drag = { id: event.pointerId, body, target, grip, last: target };
      for (const piece of pieces) Sleeping.set(piece.body, false);
      play();
    });
    image.addEventListener("pointermove", event => {
      if (drag?.id !== event.pointerId) return;
      const target = pointerPosition(event);
      const movement = Vector.sub(target, drag.target);
      if (!blockClick && Vector.magnitude(movement) < 4) return;
      blockClick = true;
      drag.target = target;
    });
    image.addEventListener("lostpointercapture", event => {
      if (drag?.id !== event.pointerId) return;
      // A quick flick can start and finish between two animation frames.
      const { body, target, last } = drag;
      const pending = Vector.sub(target, last);
      const velocity = Vector.add(body.velocity, Vector.mult(pending, 0.45));
      Body.setVelocity(body, Vector.mult(velocity, Math.min(1, 16 / Vector.magnitude(velocity))));
      drag = null;
    });
    image.addEventListener("click", event => {
      if (blockClick) event.preventDefault();
    });
  }

  document.fonts.ready.then(() => {
    new ResizeObserver(layout).observe(document.body);
    reduced.addEventListener("change", layout);
  });
})();
