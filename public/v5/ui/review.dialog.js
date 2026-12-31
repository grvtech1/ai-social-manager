// A local preview. Its controls and shortcuts never reach the editor behind it.
export function reviewDialog(name, content, signal) {
  const dialog = document.createElement('dialog');
  dialog.className = `review-dialog ${name}`;
  dialog.setAttribute('aria-labelledby', `${name}-title`);
  dialog.innerHTML = String(content);
  const close = () => {
    signal.removeEventListener('abort', close);
    if (dialog.open) dialog.close();
    dialog.remove();
  };
  signal.addEventListener('abort', close, { once: true });
  dialog.addEventListener('close', close, { once: true });
  dialog.addEventListener('keydown', (ev) => ev.stopPropagation());
  dialog.querySelector('[data-dismiss]').addEventListener('click', close);
  document.body.append(dialog);
  dialog.showModal();
  return { dialog, close };
}
