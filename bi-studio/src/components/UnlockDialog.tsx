import { useCallback, useState } from 'react';
import { Lock } from 'lucide-react';
import { useStore } from '../store';
import { Modal, btn, btnPrimary, inputCls } from './ui';
import { ShareLockedError, decodeShare } from '../engine/share';

/** Asks for the password of a locked share file, then opens it read-only. */
export function UnlockDialog({ text }: { text: string }) {
  const close = useCallback(() => useStore.getState().setUi({ unlock: null }), []);
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const open = async () => {
    setBusy(true);
    setErr('');
    try {
      useStore.getState().openShared(await decodeShare(text, pw));
    } catch (e) {
      setErr(e instanceof ShareLockedError ? e.message : e instanceof Error ? e.message : 'Could not open the file.');
      setBusy(false);
    }
  };

  return (
    <Modal title="This file is locked" onClose={close} width={420}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (pw) void open();
        }}
      >
        <p className="mb-3 flex items-start gap-2 text-xs text-pbi-mute">
          <Lock size={14} className="mt-0.5 shrink-0" /> Enter the password you were given. It is checked on this computer; nothing is sent anywhere.
        </p>
        <input autoFocus type="password" aria-label="Password" className={inputCls} value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Password" />
        {err ? (
          <p role="alert" className="mt-2 text-xs text-red-700">
            {err}
          </p>
        ) : null}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className={btn} onClick={close}>
            Cancel
          </button>
          <button type="submit" className={btnPrimary} disabled={!pw || busy}>
            {busy ? 'Opening…' : 'Open'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
