/** A whole number. Blood reads it as `i64`. A plain `number` becomes `f64`. */
export type Int = number & { readonly __int?: never }
