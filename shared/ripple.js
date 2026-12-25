// Water ripple on any element with the .btn class.
export function enableRipples() {
  document.addEventListener('pointerdown', (event) => {
    const button = event.target.closest('.btn');
    if (!button || button.disabled) return;
    const rect = button.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height);
    const drop = document.createElement('span');
    drop.className = 'ripple';
    Object.assign(drop.style, {
      width: `${size}px`, height: `${size}px`,
      left: `${event.clientX - rect.left - size / 2}px`, top: `${event.clientY - rect.top - size / 2}px`,
    });
    button.append(drop);
    setTimeout(() => drop.remove(), 650);
  });
}
