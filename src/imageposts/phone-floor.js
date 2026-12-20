// The phone check's limits, in their own file so the store can tell a kept result made with other limits (no import cycle
// with phone-check.js, which reads the store).
// PROVISIONAL: 10 px at 360 px wide is lead decision 4 of the plan and is still open with the creator. The only place it is written.
export const PHONE_MIN_PX = 10;
export const MIN_CONTRAST = 3;
