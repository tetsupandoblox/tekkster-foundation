// The cases an app's address is held to, in both places that judge one (review M4, foundation 0.7.1):
// the database's foundation.app_address_problem (migration 0010; checked by block addresses0010 of the scratch suite)
// and Ostiarch's addressProblem / safeLink (lib/links.ts; checked by lib/links.test.ts). Each says whether the address
// is accepted. Made-up sites only (.example, .invalid); no real address. Pure data.
const AT = String.fromCharCode(64); // the at sign, built so no address-looking text sits in this file
export const ADDRESS_CASES: [string, boolean][] = [
  ['https://palimpath.example.invalid', true],
  ['https://palimpath.example.invalid/app?x=1#top', true],
  ['https://Palimpath.Example.invalid', true],
  ['https://palimpath.example.invalid:8443/', true],
  ['http://localhost:3100/apps', true],
  ['http://localhost:80', true],
  ['http://127.0.0.1:3000', true],
  [`https://${'a'.repeat(300 - 'https://'.length - '.invalid'.length)}.invalid`, true],
  ['HTTPS://palimpath.example.invalid', false],
  ['http://LOCALHOST:3100', false],
  ['javascript:alert(1)', false],
  ['data:text/html,hi', false],
  ['//palimpath.example.invalid', false],
  ['palimpath.example.invalid', false],
  ['http://evil.example', false],
  ['http://localhost', false],
  ['https://localhost:3000', false],
  ['https://', false],
  ['https://-bad.example.invalid', false],
  ['https://pali path.example.invalid', false],
  ['https://palimpath.example.invalid/\t', false],
  [`https://someone${AT}palimpath.example.invalid`, false],
  ['https://palimpath.example.invalid\\evil', false],
  ['https://palimpath.example.invalid:0', false],
  ['https://palimpath.example.invalid:70000', false],
  [`https://${'a'.repeat(301 - 'https://'.length - '.invalid'.length)}.invalid`, false],
  ['https://palimpath.example.invalid/\u202Efdp.exe', false],   // a right-to-left override
  ['https://palimpath.example.invalid/a\u200Bb', false],        // a zero-width space
  ['https://palimpath.example.invalid/café', false],       // an accented letter
  ['https://pаlimpath.example.invalid', false],            // a look-alike (Cyrillic a)
];
