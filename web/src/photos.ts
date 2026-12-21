// Food photography from Unsplash (free Unsplash License), hot-linked from their CDN as Unsplash asks, with credits.
// Every photo gets the same CSS grade (.graded in index.css) so they read as one shoot in the Midnight Masala palette.
type Photo = { id: string; by: string; page: string };
export const PHOTOS: Record<string, Photo> = {
  "North Indian": { id: "1585937421612-70a008356fbe", by: "Andy Hay", page: "cooked-food-on-stainless-steel-bowl-ZN-TT10kf4o" },
  "South Indian": { id: "1694849789325-914b71ab4075", by: "Zoshua Colah", page: "dosa-with-chutney-and-sambar-breakfast-VIqcVqZ1uxM" },
  Biryani: { id: "1589302168068-964664d93dc0", by: "Shreyak Singh", page: "cooked-food-on-white-ceramic-plate-0j4bisyPo3M" },
  Chinese: { id: "1789990661731-878e7aa4a2ca", by: "Zoshua Colah", page: "stir-fried-noodles-with-vegetables-WyMXx_QIUg0" },
  Italian: { id: "1513104890138-7c749659a591", by: "Ivan Torres", page: "cheese-pizza-with-tomatoes-and-rosemary-MQUqbmszGGM" },
  "Street Food": { id: "1601050690597-df0568f70950", by: "kabir cheema", page: "samosas-with-green-chili-and-pomegranate-8T9AVksyt7s" },
};
export const HERO: Photo = { id: "1581600140682-d4e68c8cde32", by: "Marion Botella", page: "cinnamon-sticks-and-assorted-culinary-spices-uaHShoIDGeo" };
export const img = (p: Photo, w: number, h?: number) => `https://images.unsplash.com/photo-${p.id}?auto=format&fit=crop&q=70&w=${w}${h ? `&h=${h}` : ""}`;
export const photoPage = (p: Photo) => `https://unsplash.com/photos/${p.page}?utm_source=twiggy_genie&utm_medium=referral`;
