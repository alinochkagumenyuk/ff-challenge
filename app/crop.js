function openScreenshot(file) {
  const url = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Не удалось открыть изображение'));
    image.src = url;
  }).finally(() => URL.revokeObjectURL(url));
}

function screenshotCanvas(image, crop = [0, 0, 1, 1], max = 1000) {
  const left = Math.round(image.naturalWidth * crop[0]);
  const top = Math.round(image.naturalHeight * crop[1]);
  const width = Math.max(1, Math.round(image.naturalWidth * crop[2]) - left);
  const height = Math.max(1, Math.round(image.naturalHeight * crop[3]) - top);
  const scale = Math.min(1, max / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext('2d').drawImage(image, left, top, width, height, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function croppedScreenshot(image, crop) {
  const canvas = screenshotCanvas(image, crop, 2560);
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error('Не удалось обрезать изображение'));
    }, 'image/png');
  });
}

const FULL_CROP = [0, 0, 1, 1];
const CROP_CORNERS = [
  {label: 'Верхний левый угол', x: 0, y: 1},
  {label: 'Верхний правый угол', x: 2, y: 1},
  {label: 'Нижний левый угол', x: 0, y: 3},
  {label: 'Нижний правый угол', x: 2, y: 3}
];

function renderCropEditor(image) {
  return `<div class="crop-stage">
    <img src="${image}" alt="Выбранный скриншот">
    <div class="crop-shade" aria-hidden="true"><div class="crop-frame"></div></div>
    ${CROP_CORNERS.map((corner, index) => `<button type="button" class="crop-handle" data-corner="${index}" aria-label="${corner.label}"></button>`).join('')}
  </div>`;
}

function bindCropEditor(stage, crop, apply, reset) {
  const min = 0.08;
  let drag;
  const clamp = (value, lower, upper) => Math.min(upper, Math.max(lower, value));
  const refresh = () => {
    ['left', 'top', 'right', 'bottom'].forEach((side, index) => {
      stage.style.setProperty(`--crop-${side}`, `${100 * crop[index]}%`);
    });
    const unchanged = crop.every((value, index) => value === FULL_CROP[index]);
    apply.disabled = unchanged;
    reset.disabled = unchanged;
  };
  const moveCorner = (corner, x, y) => {
    crop[corner.x] = corner.x === 0 ? clamp(x, 0, crop[2] - min) : clamp(x, crop[0] + min, 1);
    crop[corner.y] = corner.y === 1 ? clamp(y, 0, crop[3] - min) : clamp(y, crop[1] + min, 1);
    refresh();
  };
  for (const handle of stage.querySelectorAll('.crop-handle')) {
    const corner = CROP_CORNERS[handle.dataset.corner];
    handle.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0) return;
      const {width, height} = stage.getBoundingClientRect();
      drag = {id: event.pointerId, x: event.clientX, y: event.clientY, width, height, crop: [...crop]};
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener('pointermove', event => {
      if (drag?.id !== event.pointerId) return;
      moveCorner(corner, drag.crop[corner.x] + (event.clientX - drag.x) / drag.width,
        drag.crop[corner.y] + (event.clientY - drag.y) / drag.height);
    });
    handle.addEventListener('lostpointercapture', event => {
      if (drag?.id === event.pointerId) drag = null;
    });
    handle.addEventListener('keydown', event => {
      const directions = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]};
      const direction = directions[event.key];
      if (!direction) return;
      event.preventDefault();
      const step = event.shiftKey ? 0.1 : 0.02;
      moveCorner(corner, crop[corner.x] + direction[0] * step, crop[corner.y] + direction[1] * step);
    });
  }
  reset.addEventListener('click', () => {
    crop.splice(0, crop.length, ...FULL_CROP);
    refresh();
  });
  refresh();
}
