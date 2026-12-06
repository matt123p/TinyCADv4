import { uiText } from "../../i18n/uiText";
import { useUiTextLanguage } from "../../i18n/useUiTextLanguage";
import React, { useMemo, useRef, useState } from 'react';
import {
  Button,
  Menu,
  MenuItemRadio,
  MenuList,
  MenuPopover,
  MenuTrigger,
} from '@fluentui/react-components';
import { OptionsRegular } from '@fluentui/react-icons';
import Papa from 'papaparse';

const separators = [
  { value: ',', get label() { return uiText("Comma (,)"); } },
  { value: ';', get label() { return uiText("Semicolon (;)"); } },
  { value: '|', get label() { return uiText("Pipe (|)"); } },
  { value: '\t', get label() { return uiText("Tab"); } },
  { value: '^', get label() { return uiText("Caret (^)"); } },
  { value: ':', get label() { return uiText("Colon (:)"); } },
  { value: '\x1e', get label() { return uiText("Record separator"); } },
  { value: '\x1f', get label() { return uiText("Unit separator"); } },
];
const delimitersToGuess = separators.map(({ value }) => value);
const previewRows = 50_000;
const maxPreviewLength = 8 * 1024 * 1024;
const pageSize = 100;

export function delimitedFormat(text: string, name: string, separator = '') {
  const directive = /^sep=([^\n])(?:\n|$)/i.exec(text);
  const declared = directive && delimitersToGuess.includes(directive[1]);
  const source = declared ? text.slice(directive[0].length) : text;
  const explicit =
    separator ||
    (declared && directive[1]) ||
    (/\.(tsv|tab)$/i.test(name) && '\t') ||
    (/\.psv$/i.test(name) && '|') ||
    (/\.ssv$/i.test(name) && ';');
  if (explicit) return { source, delimiter: explicit, detected: true };

  // Blank records should not influence file format detection.
  const sample = Papa.parse<string[]>(source, {
    delimitersToGuess,
    skipEmptyLines: true,
    preview: 10,
  });
  return {
    source,
    delimiter: sample.meta.delimiter,
    detected: !sample.errors.some(
      ({ code }) => code === 'UndetectableDelimiter',
    ),
  };
}

function parseTable(text: string, name: string, separator: string) {
  const { source, delimiter, detected } = delimitedFormat(
    text,
    name,
    separator,
  );
  const { data, errors, meta } = Papa.parse<string[]>(source, {
    delimiter,
    preview: previewRows + 1,
  });
  if (
    !meta.truncated &&
    source.endsWith('\n') &&
    data.at(-1)?.length === 1 &&
    data.at(-1)[0] === ''
  )
    data.pop();
  return {
    rows: data.slice(0, previewRows),
    delimiter,
    detected,
    invalidQuotes: errors.some(({ type }) => type === 'Quotes'),
    limited: meta.truncated || data.length > previewRows,
  };
}

export default function ProjectDelimitedTable({
  active,
  text,
  name,
}: {
  active: boolean;
  text: string;
  name: string;
}) {
  useUiTextLanguage();
  const [separator, setSeparator] = useState('');
  const [page, setPage] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const result = useMemo(
    () =>
      active && text.length <= maxPreviewLength
        ? parseTable(text, name, separator)
        : undefined,
    [active, text, name, separator],
  );

  if (!active) return null;
  if (!result)
    return (
      <p>{uiText("This file is too large for table preview. Open Text to see the contents.")}</p>
    );
  if (!result.rows.length) return <p>{uiText("This file has no rows.")}</p>;

  const automatic =
    !separator && result.detected
      ? separators.find(({ value }) => value === result.delimiter)?.label
      : undefined;
  const rowCount = result.rows.length - 1;
  const lastPage = Math.max(0, Math.ceil(rowCount / pageSize) - 1);
  const currentPage = Math.min(page, lastPage);
  const start = currentPage * pageSize;
  const end = Math.min(start + pageSize, rowCount);
  const goToPage = (page: number) => {
    setPage(page);
    if (scroll.current) scroll.current.scrollTop = 0;
  };

  return (
    <div className="project-table-preview">
      {!result.detected && (
        <p>{uiText("No separator detected. Choose one to split the text into columns.")}</p>
      )}
      {result.invalidQuotes && (
        <p>{uiText("Some fields have invalid quotes. Check the Text tab for details.")}</p>
      )}
      {result.limited && (
        <p>{uiText("Showing the first")} {previewRows.toLocaleString()}  {uiText("rows.")}</p>
      )}
      <div
        className="project-table-scroll"
        ref={scroll}
        tabIndex={0}
        role="region"
        aria-label={uiText("Delimited data")}
      >
        <table aria-label={name}>
          <thead>
            <tr>
              {result.rows[0].map((cell, column) => (
                <th key={column} scope="col">{cell}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.rows.slice(start + 1, end + 1).map((row, index) => (
              <tr key={start + index}>
                {row.map((cell, column) => (
                  <td key={column}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="project-table-controls">
        {lastPage > 0 && (
          <>
            <Button
              appearance="subtle"
              size="small"
              disabled={!currentPage}
              onClick={() => goToPage(currentPage - 1)}
            >{uiText("Previous")}</Button>
            <span aria-live="polite">
              {uiText("Rows")} {start + 1}–{end} {uiText("of")} {rowCount}
            </span>
            <Button
              appearance="subtle"
              size="small"
              disabled={currentPage === lastPage}
              onClick={() => goToPage(currentPage + 1)}
            >{uiText("Next")}</Button>
          </>
        )}
        <Menu
          positioning="above-end"
          checkedValues={{ separator: [separator] }}
          onCheckedValueChange={(_, { checkedItems }) => {
            setSeparator(checkedItems[0] ?? '');
            goToPage(0);
          }}
        >
          <MenuTrigger disableButtonEnhancement>
            <Button
              appearance="subtle"
              size="small"
              icon={<OptionsRegular />}
              aria-label={uiText("Separator")}
              title={uiText("Separator")}
            />
          </MenuTrigger>
          <MenuPopover>
            <MenuList>
              <MenuItemRadio name="separator" value="">
                {automatic ? uiText("Auto ({{value0}})", { value0: (automatic) }) : uiText("Auto")}
              </MenuItemRadio>
              {separators.map(({ value, label }) => (
                <MenuItemRadio key={value} name="separator" value={value}>{label}</MenuItemRadio>
              ))}
            </MenuList>
          </MenuPopover>
        </Menu>
      </div>
    </div>
  );
}
