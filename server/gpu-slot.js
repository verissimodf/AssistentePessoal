// Slot único de GPU compartilhado por imagem (studio.js) e vídeo (studio-video.js).
// A GPU do host é pequena e os modelos não cabem juntos: um job por vez, na ordem de chegada.
// O slot é cooperativo e em memória — reinício zera a fila e a recuperação repõe os jobs.
let holder = null;
const waiters = [];

function release(owner) {
  if (holder !== owner) return;
  const next = waiters.shift();
  if (!next) {
    holder = null;
    return;
  }
  holder = next.owner;
  next.resolve(() => release(next.owner));
}

/** Resolve com uma função de liberação idempotente quando o slot estiver livre. */
export function acquireGpu(owner) {
  return new Promise((resolve) => {
    if (!holder) {
      holder = owner;
      resolve(() => release(owner));
      return;
    }
    waiters.push({ owner, resolve });
  });
}

export const gpuHolder = () => holder;
export const gpuWaiting = () => waiters.length;
