import { BrowserWindow } from 'electron';

async function withPage<T>(html: string, width: number, use: (w: BrowserWindow) => Promise<T>): Promise<T> {
  const w = new BrowserWindow({ show: false, width, height: 800, webPreferences: { sandbox: true, contextIsolation: true, partition: 'documents' } });
  try {
    await w.loadURL(`data:text/html;charset=utf-8;base64,${Buffer.from(html, 'utf8').toString('base64')}`);
    return await use(w);
  } finally {
    w.destroy();
  }
}
/** Prints on a receipt printer. Without a chosen printer, Windows asks which one to use. */
export function printSlip(html: string, paper: 80 | 58, printer: string): Promise<void> {
  return withPage(html, paper === 80 ? 302 : 219, async (w) => {
    const height = await w.webContents.executeJavaScript('document.body.scrollHeight') as number;
    await new Promise<void>((resolve, reject) => {
      w.webContents.print({
        silent: printer !== '', deviceName: printer, printBackground: true, margins: { marginType: 'none' },
        pageSize: { width: paper * 1000, height: Math.max(60_000, Math.ceil(height * 264.6) + 5000) },
      }, (ok, reason) => {
        if (ok || /cancel/i.test(reason)) resolve();
        else reject(new Error(reason));
      });
    });
  });
}
/** A4 on the printer that the person chooses in the Windows print window. */
export const printPage = (html: string): Promise<void> =>
  withPage(html, 800, (w) => new Promise((resolve, reject) => { w.webContents.print({ silent: false, printBackground: true }, (ok, reason) => { if (ok || /cancel/i.test(reason)) resolve(); else reject(new Error(reason)); }); }));
export const toPdf = (html: string): Promise<Buffer> =>
  withPage(html, 800, (w) => w.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true }));
