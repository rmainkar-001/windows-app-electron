/** What a business can switch on. "restaurant" and "shop" are two ways of billing; a café can use both. */
export const MODULES = {
  restaurant: 'Restaurant billing: tables, kitchen, recipes, Swiggy and Zomato',
  shop: 'Shop billing: barcodes, products, loose goods by weight',
  purchases: 'Purchases and suppliers',
  staff: 'Attendance and shifts',
  analysis: 'Analysis, forecast and Ask',
  branches: 'Branches',
} as const;
export type Module = keyof typeof MODULES;
const ALL: Module[] = ['purchases', 'staff', 'analysis', 'branches'];
const RESTAURANT: Module[] = ['restaurant', ...ALL];
const SHOP: Module[] = ['shop', ...ALL];
const BOTH: Module[] = ['restaurant', 'shop', ...ALL];

/** `later` tells the owner honestly what this type of business still misses in the app. */
export const BUSINESS_TYPES = {
  restaurant: { name: 'Restaurant', modules: RESTAURANT, later: '' },
  cafe: { name: 'Cafe', modules: BOTH, later: '' },
  bakery: { name: 'Bakery', modules: BOTH, later: '' },
  supermarket: { name: 'Supermarket', modules: SHOP, later: 'Batch numbers and labels from weighing scales' },
  grocery: { name: 'Grocery store', modules: SHOP, later: 'Discount on one item' },
  general: { name: 'General store', modules: SHOP, later: 'Discount on one item' },
  retail: { name: 'Retail shop', modules: SHOP, later: 'Discount on one item' },
  clothing: { name: 'Clothing store', modules: SHOP, later: 'Sizes, colours and barcode labels' },
  electronics: { name: 'Electronics store', modules: SHOP, later: 'Serial numbers and warranty' },
  mobile: { name: 'Mobile shop', modules: SHOP, later: 'IMEI numbers, warranty and repairs' },
  furniture: { name: 'Furniture showroom', modules: SHOP, later: 'Quotations, advances and delivery' },
  automobile: { name: 'Automobile showroom', modules: SHOP, later: 'Vehicle records, quotations and advances' },
  hardware: { name: 'Hardware store', modules: SHOP, later: 'Price lists for groups' },
  wholesale: { name: 'Wholesale business', modules: SHOP, later: 'Price lists for groups, challans and IGST' },
  distribution: { name: 'Distribution business', modules: SHOP, later: 'Price lists for groups, routes and IGST' },
  pharmacy: { name: 'Pharmacy', modules: SHOP, later: 'Batch numbers and the sales records that drug rules require. Do not use it for medicines yet' },
  service: { name: 'Service centre', modules: SHOP, later: 'Job cards and service bills' },
  other: { name: 'Other', modules: SHOP, later: '' },
} as const satisfies Record<string, { name: string; modules: Module[]; later: string }>;
export type BusinessType = keyof typeof BUSINESS_TYPES;
export const isShopOnly = (modules: readonly Module[]): boolean => !modules.includes('restaurant');

/** The restaurant words of the app in the words of a shop. Whole phrases first, then single words. */
const PHRASES: [RegExp, string][] = [
  [/\bLeft after ingredients\b/g, 'Left after cost of goods'], [/\bIngredients cost\b/g, 'Cost of goods'], [/\bingredients cost\b/g, 'goods cost'],
  [/\bdishes without a recipe\b/g, 'products without a purchase price'], [/\bAdd a recipe\b/g, 'Add a purchase price'], [/\b[Nn]o recipe\b/g, 'No cost'], [/\brecipes\b/g, 'product links'],
  [/\bFood cost\b/g, 'Cost share'], [/\bfood cost\b/g, 'cost share'], [/\bportion sizes, supplier prices and low-margin dishes\b/g, 'supplier prices and low-margin products'],
  [/, or a slightly smaller portion\b/g, ''], [/\bHave staff recommend it, or place it higher on the menu\b/g, 'Have staff recommend it, or give it a better place in the shop'],
  [/\bShow it first on the menu\b/g, 'Keep it well in stock'], [/\bGuests love it\b/g, 'It sells well'], [/\bfew people order it\b/g, 'few people buy it'], [/\bNobody ordered it\b/g, 'Nobody bought it'],
  [/\bingredient cost is missing\b/g, 'cost is missing'], [/\bSpilled or burnt\b/g, 'Damaged'], [/\bReturned by guest\b/g, 'Returned by customer'], [/\bportions\b/g, 'units'], [/\bportion\b/g, 'unit'],
  [/\bon the menu\b/g, 'in the list'], [/\bMenu and recipes\b/g, 'Products'],
];
const WORDS: Record<string, string> = { ingredient: 'product', ingredients: 'products', dish: 'product', dishes: 'products', restaurant: 'shop', restaurants: 'shops', guest: 'customer', guests: 'customers', menu: 'products', kitchen: 'shop' };
export function shopWords(text: string): string {
  let s = text;
  for (const [from, to] of PHRASES) s = s.replace(from, to);
  return s.replace(/\b(ingredients?|dish(?:es)?|restaurants?|guests?|menu|kitchen)\b/gi, (w) => { const x = WORDS[w.toLowerCase()]!; return w[0] === w[0]!.toUpperCase() ? x[0]!.toUpperCase() + x.slice(1) : x; });
}
