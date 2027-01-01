import { shopWords } from '../shared/business';

let shop = false;
/** Set before anything is drawn, from the modules of the business. */
export const useShopWords = (on: boolean): void => { shop = on; };
export const inShop = (): boolean => shop;
/** For texts written in the app. Never pass names that people typed. */
export const t = (text: string): string => (shop ? shopWords(text) : text);
