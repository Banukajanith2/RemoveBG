import { useEffect, useRef, useState } from 'react';

/** Image file from a clipboard read, if any. */
async function readClipboardImage(): Promise<File | null> {
  const clip = navigator.clipboard as Clipboard & { read?: () => Promise<ClipboardItem[]> };
  if (!clip?.read) return null;
  for (const item of await clip.read()) {
    const type = item.types.find((t) => t.startsWith('image/'));
    if (type) {
      const blob = await item.getType(type);
      return new File([blob], `pasted.${type.split('/')[1] ?? 'png'}`, { type });
    }
  }
  return null;
}

/** Choose and Paste buttons. Also handles Ctrl+V and drag and drop anywhere on the page. */
export function Pickers({
  onFile,
  onError,
  size = 'large',
}: {
  onFile: (f: File) => void;
  onError: (msg: string) => void;
  size?: 'large' | 'small';
}) {
  const input = useRef<HTMLInputElement>(null);
  const onFileRef = useRef(onFile);
  onFileRef.current = onFile;

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const f = Array.from(e.clipboardData?.files ?? []).find((x) => x.type.startsWith('image/'));
      if (f) {
        e.preventDefault();
        onFileRef.current(f);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);

  const paste = async () => {
    try {
      const f = await readClipboardImage();
      if (f) onFile(f);
      else onError('No image found on the clipboard. Copy an image first, or press Ctrl+V.');
    } catch {
      onError('The browser blocked clipboard access. Press Ctrl+V instead.');
    }
  };

  return (
    <div className={`pickers ${size}`}>
      <input
        ref={input}
        id="file-input"
        aria-label="Choose a photo"
        type="file"
        accept="image/*"
        className="visually-hidden"
        tabIndex={-1}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = '';
        }}
      />
      <button type="button" className="pill solid" onClick={() => input.current?.click()}>
        Choose photo
      </button>
      <button type="button" className="pill outline" onClick={paste}>
        Paste
      </button>
    </div>
  );
}

/** Full-page drop target with a visible overlay while dragging. */
export function PageDrop({ onFile }: { onFile: (f: File) => void }) {
  const [over, setOver] = useState(false);
  const onFileRef = useRef(onFile);
  onFileRef.current = onFile;

  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setOver(true);
    };
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (!depth) setOver(false);
    };
    const overFn = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setOver(false);
      const f = Array.from(e.dataTransfer?.files ?? []).find((x) => x.type.startsWith('image/')) ?? e.dataTransfer?.files[0];
      if (f) onFileRef.current(f);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', overFn);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', overFn);
      window.removeEventListener('drop', drop);
    };
  }, []);

  return over ? (
    <div className="drop-overlay" aria-hidden="true">
      <div>Drop your photo</div>
    </div>
  ) : null;
}
