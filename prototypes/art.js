// Seeded landscape studies. Draw each print once at twice its display resolution.
const prints = new Map();
function landscape(canvas) {
  const type = canvas.dataset.art;
  const wide = type === "forest";
  const w = wide ? 1200 : 240,
    h = wide ? 300 : 240;
  canvas.width = w * 2;
  canvas.height = h * 2;
  const ctx = canvas.getContext("2d");
  if (prints.has(type)) {
    ctx.drawImage(prints.get(type), 0, 0);
    return;
  }
  ctx.scale(2, 2);
  let seed = 37;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const colors =
    type === "sand"
      ? ["#f9ebcd", "#ecc598", "#dfa472", "#bd7053", "#914a38", "#66392f"]
      : type === "lake"
        ? ["#e1ebec", "#c7d8de", "#97b6c3", "#648da2", "#406477", "#243e53"]
        : [
            "#f5f4e9",
            "#dce3d5",
            "#becfbe",
            "#94af9e",
            "#618876",
            "#325f50",
            "#143f34",
          ];
  ctx.fillStyle = colors[0];
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = type === "sand" ? "#db8051" : "#edc486";
  const sx = wide ? 898 : 151,
    sy = wide ? 83 : 72;
  ctx.beginPath();
  ctx.arc(sx, sy, wide ? 41 : 30, 0, 7);
  ctx.fill();
  function pine(x, y, size) {
    ctx.beginPath();
    ctx.moveTo(x, y - size);
    for (const side of [1, -1]) {
      for (let j = 1; j <= 30; j++) {
        const t = side === 1 ? j / 30 : 1 - j / 30;
        ctx.lineTo(
          x + side * size * t * (0.045 + rand() * 0.13),
          y - size * (1 - t),
        );
      }
      ctx.lineTo(x, y);
    }
    ctx.fill();
  }
  for (let k = 1; k < colors.length; k++) {
    ctx.fillStyle = colors[k];
    const points = [];
    let noise = 0;
    for (let x = 0; x <= w; x++) {
      noise = noise * 0.96 + (rand() - 0.5) * (type === "sand" ? 0.16 : 2.3);
      const y = wide
        ? 80 +
          k * 38 +
          Math.sin(x / 89 + k * 1.6) * 31 +
          Math.sin(x / 37 + k) * 8 +
          noise -
          (x - 850) * 0.117
        : 64 + 32 * k + Math.sin(x / 55 + k * 2) * 28 + noise;
      points.push(y);
      if (type !== "sand" && k >= 3 && rand() < 0.6)
        pine(x, y + 4, 4 + rand() * (k - 2) * 5);
    }
    ctx.beginPath();
    ctx.moveTo(0, h);
    points.forEach((y, x) => ctx.lineTo(x, y));
    ctx.lineTo(w, h);
    ctx.fill();
    if (wide && k >= 4) {
      for (let i = 0; i < 145; i++) {
        const x = Math.floor(1200 - rand() ** 2 * (k === 6 ? 290 : 570));
        pine(
          x,
          points[x] + 8,
          10 + rand() ** 3 * (k - 3) * Math.max(6, (x - 820) * 0.13),
        );
      }
    }
    if (type === "lake" && k === 3) {
      ctx.fillStyle = "#cfdee1";
      ctx.fillRect(0, 154, w, 90);
      ctx.fillStyle = "#95b6c4";
      for (let i = 0; i < 100; i++)
        ctx.fillRect(rand() * w, 154 + rand() * 75, rand() * 52, 1);
    }
  }
  if (wide) {
    ctx.fillStyle = "#183e33";
    for (const [x, size] of [
      [1010, 80],
      [1050, 130],
      [1090, 110],
      [1140, 205],
      [1180, 176],
      [1200, 242],
    ])
      pine(x, 315, size);
    ctx.strokeStyle = "#456253";
    ctx.lineWidth = 1.7;
    for (const [x, y, r] of [
      [712, 75, 10],
      [747, 55, 7],
      [680, 97, 6],
      [778, 83, 5],
    ]) {
      ctx.beginPath();
      ctx.moveTo(x - r, y - 4);
      ctx.quadraticCurveTo(x - 3, y - 4, x, y);
      ctx.quadraticCurveTo(x + 3, y - 6, x + r, y - 6);
      ctx.stroke();
    }
    const fade = ctx.createLinearGradient(280, 0, 825, 0);
    fade.addColorStop(0, "#f5f4e9");
    fade.addColorStop(1, "#f5f4e900");
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, w, h);
  }
  const pixels = ctx.getImageData(0, 0, 2 * w, 2 * h);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const grain = (rand() - 0.5) * 20;
    for (let j = 0; j < 3; j++) pixels.data[i + j] += grain;
  }
  ctx.putImageData(pixels, 0, 0);
  prints.set(type, canvas);
}
