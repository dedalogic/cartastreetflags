// Día de la Burger: precio especial de estas burgers, solo el día en que se enciende desde /admin (se apaga solo a medianoche).
import { chile } from "./_horario.mjs";
export const DIA_PRECIO = 6990;
export const DIA_IDS = ["tercio-libra", "crunchy-one", "cheddar-melt", "bacon-master", "honey-mustang", "picky-meat"];
export const diaActivo = (est, now = Date.now()) => !!(est && est.dia && est.dia.on === true && est.dia.fecha === chile(now).dia);
export const diaPublico = (est, now = Date.now()) => ({ on: diaActivo(est, now), precio: DIA_PRECIO, ids: DIA_IDS });
