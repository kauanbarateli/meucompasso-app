/**
 * ARQUIVO GERADO por `pnpm senhas:gerar` (infra/senhas/gerar.ts). Não edite.
 *
 * Origem: @zxcvbn-ts/language-common 4.2.0 (MIT), dicionário "passwords-common".
 * Filtro: de 15 a 128 caracteres, em minúsculas, sem repetição: 41 senhas.
 * Recorte do dicionário usado na configuração local do Cofre.
 *
 * ── LICENSE (MIT), de @zxcvbn-ts/dictionary-compression ──
 * MIT License
 *
 * Copyright (c) 2024 zxcvbn-ts
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 *
 * ── NOTICE.md ──
 * This package includes data derived from third-party sources in passwords.json and diceware.json.
 *
 * passwords.json
 * Source: Mark Burnett's ten million passwords release
 * (https://medium.com/xato-security/today-i-am-releasing-ten-million-passwords-b6278bbe7495)
 * As in the original zxcvbn (https://github.com/dropbox/zxcvbn#acknowledgments):
 * Mark Burnett for releasing his 10M password corpus and for his 2005 book, Perfect Passwords: Selection, Protection, Authentication.
 * License: the source author states that he is releasing the data set to the public domain
 * (see the source article above). No position is taken here on the legal effect of that
 * dedication in every jurisdiction.
 *
 * diceware.json
 * Source: Electronic Frontier Foundation, "New Wordlists for Random Passphrases" (2016)
 * (https://www.eff.org/deeplinks/2016/07/new-wordlists-random-passphrases)
 * Obtained via https://github.com/dmuth/diceware/blob/main/assets/wordlist/wordlist-5-dice-eff.js
 * (Apache-2.0 repository; the wordlist there is credited to the EFF page above).
 * License: no licence is stated for the wordlist itself. The EFF website states that its original
 * material is licensed under Creative Commons Attribution 4.0 International (CC BY 4.0)
 * (https://www.eff.org/copyright).
 *
 * Any redistribution of this package must retain this notice.
 *
 * ── THIRD_PARTY_LICENSES.md ──
 * passwords.json:
 * - Mark Burnett, ten million passwords release
 *   License: public domain, as stated by the source author in the release article (legal effect may vary by jurisdiction)
 *   Source: https://medium.com/xato-security/today-i-am-releasing-ten-million-passwords-b6278bbe7495
 *
 * diceware.json:
 * - EFF wordlists for random passphrases (via https://github.com/dmuth/diceware)
 *   License: no licence stated for the wordlist itself; EFF site terms state CC BY 4.0 for original material
 *   Source: https://www.eff.org/deeplinks/2016/07/new-wordlists-random-passphrases
 *   Terms: https://www.eff.org/copyright
 *   Intermediate: https://github.com/dmuth/diceware/blob/main/assets/wordlist/wordlist-5-dice-eff.js (Apache-2.0 repository)
 */
export const SENHAS_LONGAS_CONHECIDAS: ReadonlySet<string> = new Set(
  `mailcreated5240
polniypizdec0211
123456789987654321
1qaz2wsx3edc4rfv
momsanaladventure
hd764nw5d7e1vb1
qazwsxedcrfvtgb
23176djivanfros
123456789qwerty
12345678900987654321
qwerty123456789
polniypizdec110211
12345678987654321
q1w2e3r4t5y6u7i8
zqjphsyf6ctifgu
lhbjkjubz2957704
1qazxsw23edcvfr4
nemvxyheqdd5oqxyxyzi
passwordpassword
1234qwerasdfzxcv
1234567890987654321
1234567890qwerty
q1w2e3r4t5y6u7i8o9p0
passwordstandard
bpgjldsgjldthnf
1234567887654321
zxcvbnm123456789
122333444455555
111222333444555
qwertyuiop12345
1qa2ws3ed4rf5tg
nick1234-rem936
qwertasdfgzxcvb
aksjdlasdakj89879
lytdybrbdfvgbhf
passwordassword
420842084208555
polniypizdec1102
ne_e_pod_chehyl
hd764nw5d7e1vbv
bhrh0h2oof6xbqjeh`.split("\n"),
);
