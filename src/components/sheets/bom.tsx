import React, { FunctionComponent } from 'react';
import { useTranslation } from 'react-i18next';
import { Dispatch } from 'redux';
import { BomColumn, bomCellValue, bomGrandTotal, dsnBomEntry, normalizeBomColumns } from '../../model/dsnBomEntry';

export interface BomProps {
  bom: dsnBomEntry[];
  columns?: readonly BomColumn[];
  dispatch: Dispatch<any>;
}

const numericColumns = new Set<BomColumn>(['quantity', 'unitCost', 'totalCost']);

function webLinkHref(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
  } catch {
    return undefined;
  }
}

export const Bom: FunctionComponent<BomProps> = (props: BomProps) => {
  const { t } = useTranslation();
  const entries = props.bom ?? [];
  const columns = normalizeBomColumns(props.columns);
  const grandTotalLabel = t('bom.grandTotal');
  const total = bomGrandTotal(entries, columns, grandTotalLabel);

  return (
    <div style={{ width: '100%', height: '100%' }}>
      <div className="scroll-container">
        <div className="bom-sheet-content">
          <h1 className="bom-header">{t('bom.title')}</h1>
          <div className="bom-table-frame">
            <table className="bomTable">
              <thead>
                <tr>
                  {columns.map((column) => (
                    <th key={column} scope="col" data-numeric={numericColumns.has(column) || undefined}>
                      {t(`bom.${column}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr key={JSON.stringify(entry)}>
                    {columns.map((column) => {
                      const value = bomCellValue(entry, column);
                      const href = column === 'webLink' ? webLinkHref(value) : undefined;
                      return <td key={column} data-numeric={numericColumns.has(column) || undefined}>
                        {href ? <a href={href} target="_blank" rel="noopener noreferrer">{value}</a> : value}
                      </td>;
                    })}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  {total.map((cell, index) => cell === grandTotalLabel || total.length === 1
                    ? <th key={index} scope="row">{cell}</th> : <td key={index}>{cell}</td>)}
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
