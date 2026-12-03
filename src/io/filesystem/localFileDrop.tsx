import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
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
import { isBoardFile, isDrawingFile } from '../../../shared/drawingFiles';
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
  fill: { flex: '1 0 auto', alignContent: 'center' },
  dragging: {
    border: `2px dashed ${tokens.colorBrandStroke1}`,
    backgroundColor: tokens.colorBrandBackground2,
  },
  icon: { fontSize: '32px' },
  description: { marginTop: tokens.spacingVerticalL, marginBottom: 0 },
});

export function LocalFileDropTarget({ openFile, fill }: {
  openFile(file: File): void;
  fill?: boolean;
}) {
  const styles = useStyles();
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [invalidFile, setInvalidFile] = useState(false);

  function open(files: FileList) {
    if (files.length !== 1 || !(isDrawingFile(files[0].name) || isBoardFile(files[0].name) || /\.tclib$/i.test(files[0].name))) {
      setInvalidFile(true);
      return;
    }
    openFile(files[0]);
  }

  return (
    <>
      <div
        className={mergeClasses(styles.target, fill && styles.fill, dragging && styles.dragging)}
        role="group"
        aria-label={t('dialogues.localFileDrop.dropTarget')}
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
        <strong>{t('dialogues.localFileDrop.instructions')}</strong>
        <Button onClick={() => input.current?.click()}>{t('dialogues.localFileDrop.chooseFile')}</Button>
        <input
          ref={input}
          type="file"
          accept=".dsn,.dzn,.dpn,.tclib"
          hidden
          onChange={(event) => {
            const { files } = event.currentTarget;
            if (files?.length) open(files);
            event.currentTarget.value = '';
          }}
        />
        {invalidFile && <span role="alert">{t('dialogues.localFileDrop.invalidFile')}</span>}
      </div>
      <p className={styles.description}>
        {t('dialogues.localFileDrop.description')}
      </p>
    </>
  );
}

function LocalFileDrop({ finish }: { finish(file?: File): void }) {
  const { t } = useTranslation();
  return (
    <Dialog open onOpenChange={(_, { open }) => { if (!open) finish(); }}>
      <DialogSurface
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => event.preventDefault()}
      >
        <DialogBody>
          <DialogTitle>{t('dialogues.localFileDrop.title')}</DialogTitle>
          <DialogContent>
            <LocalFileDropTarget openFile={finish} />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => finish()}>{t('common.cancel')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

export function pickDroppedLocalFile() {
  return showWorkspaceDialog<File>((finish) => <LocalFileDrop finish={finish} />);
}
