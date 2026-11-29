import React, { useRef, useState } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import { ArrowUploadRegular } from '@fluentui/react-icons';
import { isDrawingFile } from '../../../shared/drawingFiles';
import { showWorkspaceDialog } from '../workspace/browserWorkspace';

const useStyles = makeStyles({
  target: {
    display: 'grid',
    justifyItems: 'center',
    gap: tokens.spacingVerticalM,
    padding: tokens.spacingHorizontalXL,
    border: `2px dashed ${tokens.colorNeutralStrokeAccessible}`,
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
    textAlign: 'center',
  },
  dragging: {
    border: `2px dashed ${tokens.colorBrandStroke1}`,
    backgroundColor: tokens.colorBrandBackground2,
  },
  icon: { fontSize: '32px' },
  description: { marginTop: tokens.spacingVerticalL, marginBottom: 0 },
});

function LocalFileDrop({ finish }: { finish(file?: File): void }) {
  const styles = useStyles();
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');

  function open(files: FileList) {
    if (files.length !== 1 || !(isDrawingFile(files[0].name) || /\.tclib$/i.test(files[0].name))) {
      setError('Choose one TinyCAD file ending in .dsn, .dzn, or .tclib.');
      return;
    }
    finish(files[0]);
  }

  return (
    <Dialog open onOpenChange={(_, { open }) => { if (!open) finish(); }}>
      <DialogSurface
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => event.preventDefault()}
      >
        <DialogBody>
          <DialogTitle>Open Local File</DialogTitle>
          <DialogContent>
            <div
              className={mergeClasses(styles.target, dragging && styles.dragging)}
              role="group"
              aria-label="Drop a TinyCAD file"
              onDragOver={(event) => {
                event.preventDefault();
                event.dataTransfer.dropEffect = 'copy';
                setDragging(true);
              }}
              onDragLeave={(event) => {
                if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget))
                  setDragging(false);
              }}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                open(event.dataTransfer.files);
              }}
            >
              <ArrowUploadRegular className={styles.icon} aria-hidden />
              <strong>Drag a TinyCAD drawing or library here</strong>
              <Button onClick={() => input.current?.click()}>Choose File</Button>
              <input
                ref={input}
                type="file"
                accept=".dsn,.dzn,.tclib"
                hidden
                onChange={(event) => {
                  const { files } = event.currentTarget;
                  if (files?.length) open(files);
                  event.currentTarget.value = '';
                }}
              />
              {error && <span role="alert">{error}</span>}
            </div>
            <p className={styles.description}>
              This browser opens local files as copies. Save downloads your edited file.
              For a better experience, use a browser that supports opening and saving files directly.
            </p>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => finish()}>Cancel</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

export function pickDroppedLocalFile() {
  return showWorkspaceDialog<File>((finish) => <LocalFileDrop finish={finish} />);
}
