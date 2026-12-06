import React, { FunctionComponent } from 'react';
import { useTranslation } from 'react-i18next';
import { Dispatch } from 'redux';
import { dsnBomEntry, totalBomPrice } from '../../model/dsnBomEntry';

export interface BomProps {
  bom: dsnBomEntry[];
  dispatch: Dispatch<any>;
}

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
  const total = totalBomPrice(entries);

  return (
    <div style={{ width: '100%', height: '100%' }}>
      <div className="scroll-container">
        <div>
          <h1 className="bom-header">{t('bom.title')}</h1>
          <table className="table-container bomTable">
            <thead>
              <tr>
                <th>{t('bom.reference')}</th>
                <th>{t('bom.quantity')}</th>
                <th>{t('bom.name')}</th>
                <th>{t('bom.vendor')}</th>
                <th>{t('bom.sku')}</th>
                <th>{t('bom.unitPrice')}</th>
                <th>{t('bom.webLink')}</th>
                <th>{t('bom.lineTotal')}</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => {
                const href = webLinkHref(entry.WebLink);
                return (
                  <tr key={JSON.stringify([entry.Name, entry.Vendor, entry.SKU, entry.Price, entry.WebLink])}>
                    <td>{entry.References.join(', ')}</td>
                    <td>{entry.Quantity}</td>
                    <td>{entry.Name}</td>
                    <td>{entry.Vendor}</td>
                    <td>{entry.SKU}</td>
                    <td>{entry.Price}</td>
                    <td>
                      {href ? <a href={href} target="_blank" rel="noopener noreferrer">{entry.WebLink}</a> : entry.WebLink}
                    </td>
                    <td>{totalBomPrice([entry])}</td>
                  </tr>
                );
              })}
            </tbody>
            {total && (
              <tfoot>
                <tr>
                  <th colSpan={7} scope="row">{t('bom.grandTotal')}</th>
                  <td>{total}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
};
