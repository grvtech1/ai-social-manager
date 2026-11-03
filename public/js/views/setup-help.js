// Setup help texts may name the setting's current value with {value}, so a hint never repeats a number that Setup can
// change (the safe-area hint used to say "leave this at 470" whatever was saved).
export const helpWithValue = (help, value) => String(help ?? '').replaceAll('{value}', String(value ?? ''));
