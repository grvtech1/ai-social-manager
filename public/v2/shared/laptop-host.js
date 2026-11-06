// R4-V2: is this page open on the laptop itself? The server refuses some changes from the phone address (settings, backups, releasing the stop),
// and a page asks the same question first so it can show the change as unavailable. Only the laptop's own addresses count; any other host
// (the phone's address, a name, an empty value) is the phone.
const LAPTOP_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

export const isLaptopHost = (hostname) => LAPTOP_HOSTS.has(String(hostname ?? '').toLowerCase());
