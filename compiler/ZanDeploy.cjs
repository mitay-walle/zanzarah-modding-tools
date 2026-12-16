'use strict';
const resolutionModule=(()=>{const module={};
'use strict';
// Adapted from Albeoris/ZanzarahResolutionPatcher bdd5d1f93af3da5e8fc64becc80ab50bd11eb2f5.
// See LICENSE-Albeoris.txt. Only the exact Steam image gets the automatic FOV changes.
const { createHash } = require('crypto');
const stock = ['640x480', '800x600', '1024x768'];
const steam = '1e90cb72ab83c88c74bf3488d9c9e56dd9fd18abf6e66c4fe98f375b9f6e2cdc';
const hash = data => createHash('sha256').update(data).digest('hex');
const trailer = Buffer.from('030000000000010000005a5a5250', 'hex');

function parse(values) {
  const modes = values.map(value => {
    const m = /^(\d{1,5})\s*[xГ—]\s*(\d{1,5})$/i.exec(String(value).trim());
    if (!m || m.slice(1).some(n => +n < 1 || +n > 65535))
      throw Error('Enter width x height, for example 1920x1080. Each number must be 1вЂ“65535.');
    return Number(m[1]) + 'x' + Number(m[2]);
  });
  if (modes.length !== 3 || new Set(modes).size !== 3) throw Error('Choose three distinct resolutions.');
  return modes;
}

function record(mode) {
  const [width, height] = mode.split('x').map(Number);
  const bytes = Buffer.alloc(6);
  bytes.writeUInt32LE(width);
  bytes.writeUInt16LE(height, 4);
  return bytes;
}

// Six tables repeat the same relative layout. Standalone occurrences (e.g. two
// extra 1024x768 literals in Steam) must never be treated as menu entries.
function tables(image, modes) {
  const hits = modes.map(mode => {
    const pattern = record(mode);
    const list = [];
    for (let i = image.indexOf(pattern); i >= 0; i = image.indexOf(pattern, i + 6)) {
      if (list.length >= 256) throw Error('Too many resolution candidates.');
      list.push(i);
    }
    return list;
  });
  const layouts = new Map();
  for (let a = 0; a < 2; a++) for (let b = a + 1; b < 3; b++) {
    const shifts = new Map();
    for (const x of hits[a]) for (const y of hits[b]) {
      if (!shifts.has(y - x)) shifts.set(y - x, []);
      shifts.get(y - x).push(x);
    }
    for (const [shift, offsets] of shifts) {
      if (offsets.length !== 6) continue;
      const key = offsets.map(x => x - offsets[0]).join();
      if (!layouts.has(key)) layouts.set(key, new Map());
      const layout = layouts.get(key);
      for (const [slot, values] of [[a, offsets], [b, offsets.map(x => x + shift)]]) {
        if (layout.has(slot) && layout.get(slot).join() !== values.join()) layout.ambiguous = true;
        layout.set(slot, values);
      }
    }
  }
  const matches = [...layouts.values()].filter(l => !l.ambiguous && l.size === 3);
  if (matches.length !== 1) throw Error('Cannot identify all three resolution tables safely. Check zanthp.exe.');
  const result = modes.map((_, i) => matches[0].get(i));
  const all = result.flat().sort((a,b) => a-b);
  if (all.some((x,i) => i && x < all[i-1]+6)) throw Error('Overlapping resolution records.');
  return result;
}

function inspect(bytes) {
  if (bytes.length < 512 || bytes.toString('ascii', 0, 2) !== 'MZ') throw Error('Invalid zanthp.exe.');
  const pe = bytes.readUInt32LE(60);
  if (pe + 248 > bytes.length || bytes.readUInt32LE(pe) !== 0x4550 ||
      bytes.readUInt16LE(pe+4) !== 0x14c || bytes.readUInt16LE(pe+24) !== 0x10b)
    throw Error('Expected the 32-bit Windows edition of ZanZarah.');
  const tagged = bytes.subarray(-4).equals(trailer.subarray(-4));
  let modes = stock;
  if (tagged) {
    if (!bytes.subarray(-14).equals(trailer)) throw Error('Unsupported ZZRP metadata.');
    const data = bytes.subarray(-32);
    modes = parse([0,6,12].map(i => data.readUInt32LE(i) + 'x' + data.readUInt16LE(i+4)));
  }
  const image = tagged ? bytes.subarray(0,-32) : bytes;
  const offsets = tables(image, modes);
  const normalized = Buffer.from(image);
  offsets.forEach((list,i) => list.forEach(pos => record(stock[i]).copy(normalized, pos)));
  const firstSection = pe + 24 + image.readUInt16LE(pe+20);
  const count = image.readUInt16LE(pe+6);
  if (!count || count > 96 || firstSection + count*40 > image.length) throw Error('Invalid game section table.');
  let existingFov = false;
  for (let i=0; i<count; i++) {
    const start = firstSection + i*40;
    if (image.subarray(start, start+8).equals(Buffer.from('.fovfix\0'))) existingFov = true;
  }
  const digest = hash(normalized);
  const supported = digest === steam || digest === '45d0aacf0290209e48468e58e2dc8ac8527412f401ef814b984f00ff6d10798a';
  return { image, modes, offsets, existingFov, canFix: digest === steam, supported };
}

// Fixed delta from the upstream 743506 reference output. Never apply to other builds.
function steamFov(image) {
  const output = Buffer.concat([image, Buffer.alloc(4096)]);
  output.writeUInt16LE(7, 0x136);
  output.writeUInt32LE(0x241000, 0x180);
  output.write('.fovfix', 0x318, 'ascii');
  [0x100, 0x240000, 4096, image.length].forEach((value,i) => output.writeUInt32LE(value, 0x320+i*4));
  output.writeUInt32LE(0x60000020, 0x33c);
  output.fill(0xcc, 0x755f, 0x755f+42);
  output.write('e99c8a2300', 0x755f, 'hex');
  output.write('5589E583EC085689CE8B45088B550C3D0000803F752781FA0000403F751F833D68AC6100007E16DB056CAC6100DB0568AC6100DEF9D84D0CD95DF8EB038945F88955FC8D45F850FF7618B8D09F4E00FFD083C4088946185EC9C20800', image.length, 'hex');
  return output;
}

function patch(bytes, values, automatic) {
  const modes = parse(values);
  const { image, offsets, canFix, existingFov } = inspect(bytes);
  if (automatic && !existingFov && !canFix) throw Error('Automatic FOV requires the verified Steam build.');
  const result = automatic && !existingFov ? steamFov(image) : Buffer.from(image);
  const records = modes.map(record);
  offsets.forEach((list,i) => list.forEach(pos => records[i].copy(result, pos)));
  const out = Buffer.concat([result, ...records, trailer]);
  const check = inspect(out);
  if (JSON.stringify(check.offsets) !== JSON.stringify(offsets)) throw Error('Resolution verification failed.');
  return out;
}

function manualFov(mode) {
  const [w,h] = mode.split('x').map(Number);
  return 'fov ' + Math.max(1, Math.round(15*w/h))*50 + ',750';
}
module.exports = { stock, inspect, parse, patch, manualFov, hash };

return module.exports;})();
const controlsModule=(()=>{const module={};
'use strict';
// Steam 743506 only. See resolution.inspect for the normalized image fingerprints.
// Fixed 12-byte ASCII labels in unused .rdata padding, including a trailing NUL.
// Keyboard offsets are DirectInput scan codes. Mouse buttons use DIMOUSESTATE2.
function names() {
  const keys = {
    1:'Esc',12:'-',13:'=',14:'Backspace',15:'Tab',26:'[',27:']',28:'Enter',29:'Left Ctrl',
    39:';',40:"'",41:'\x60',42:'Left Shift',43:'\\',51:',',52:'.',53:'/',54:'Right Shift',
    55:'Num *',56:'Left Alt',57:'Space',58:'Caps Lock',69:'Num Lock',70:'Scroll Lock',
    74:'Num -',78:'Num +',83:'Num .',86:'OEM 102',87:'F11',88:'F12',100:'F13',101:'F14',102:'F15',
    156:'Num Enter',157:'Right Ctrl',181:'Num /',183:'Print Scr',184:'Right Alt',197:'Pause',
    199:'Home',200:'Up Arrow',201:'PgUp',203:'Left Arrow',205:'Right Arrow',207:'End',
    208:'Down Arrow',209:'PgDn',210:'Insert',211:'Delete',219:'Left Win',220:'Right Win',221:'Menu',
  };
  for (const [first,row] of [[2,'1234567890'],[16,'QWERTYUIOP'],[30,'ASDFGHJKL'],[44,'ZXCVBNM']])
    [...row].forEach((letter,i) => keys[first+i] = letter);
  [82,79,80,81,75,76,77,71,72,73].forEach((key,i) => keys[key] = 'Num ' + i);
  for (let i=0; i<10; i++) keys[59+i] = 'F' + (i+1);
  ['Mouse Left','Mouse Right','Mouse Mid','Mouse 4','Mouse 5','Mouse 6','Mouse 7','Mouse 8']
    .forEach((name,i) => keys[268+i] = name);
  keys[256] = 'Mouse X';
  keys[260] = 'Mouse Y';
  keys[264] = 'Mouse Wheel';
  const bytes = Buffer.alloc(276*12);
  for (const [id,label] of Object.entries(keys)) bytes.write(label,Number(id)*12,11,'ascii');
  return bytes;
}

// Replace only the label lookup in the game's binding formatter. Keep the
// existing undefined and ID fallback branches, string copy and epilogue.
// EAX=device, [EDI+8]=offset, [EBP+12]=output. 0x417ce1 formats unknown IDs.
const labels = [
  [0x280, Buffer.from('f0de0100','hex')], // .rdata virtual size through the last label
  [0x1c2200, names()],
  [0x17c59, Buffer.from([
    '8b5d0c8b570885c07415',               // keyboard goes directly to scan-code bounds check
    '83f801757990909083fa137771',         // mouse axes and buttons 0..19
    '81c200010000eb0881faff0000007761',   // map to 256..275, reject keys above 255
    '6bd20c81c200225c00803a007453',       // table + 12 * index, reject empty labels
    '5253e8cbd3110083c408eb6b',           // game string copy, return success
  ].join(''),'hex')],
];
// Steam 743506 has space at the ends of .text and .data1. Extend their virtual
// sizes within existing alignment. Reuse the game's control constructors,
// destructor paths and menu lifetime. Keep Amy Y independent of the native Mouse Inversion field.
// 0x61fa50 = current control ID, +4 = Amy Y flag, +8 = caption.
const previousMenu = [
  [0x230,'902f1a00'], [0x2d0,'602a0000'],
  [0x1f0a58,'416d79205900'],
  // Begin with the standard inversion control (ID 6020).
  [0x3f93f, 'e85c451600909090'],
  [0x1a3ea0, 'c70550fa6100206000008b45bc055e010000c3'],
  // Reuse the original label constructor for the Amy Y caption.
  [0x3f971, 'e93d451600909090'],
  [0x1a3eb3, '803d50fa610021740d8d4dace87790eeffe9b0bae9ffbe58fa6100e9afbae9ff'],
  // Place the extra checkbox 20 pixels left of its label.
  [0x3fa0d, 'e9c144160090'],
  [0x1a3ed3, '803d50fa610021740b8345e4126a64e92cbbe9ff836dc0146a64e921bbe9ff'],
  // Pass the current control ID and parent to the native checkbox.
  [0x3fac3, 'e92a441600909090'],
  [0x1a3ef2, 'ff3550fa6100ff75c8e9cbbbe9ff'],
  // Read session inversion for 6021 and restore the original x before Presets.
  [0x3fae9, 'e91244160090'],
  [0x1a3f00, '803d50fa610021740b8b8310010000e9dbbbe9ff836dc03c8b4dc86821600000e84447edff85c074098a0d54fa61008848058b45bc0590010000e9f0bbe9ff'],
  // After 6020, repeat the native label and checkbox path on the same row.
  [0x3fb27, 'e913441600909090'],
  [0x1a3f3f, 'ff0550fa61008345c050e909bae9ff'],
  // Handle only ID 6021. Other controls use the existing switch.
  [0x422ee, 'e95b1c1600'],
  [0x1a3f4e, '3d21600000740a05ff9fffffe994e3e9ff8d4e1c50e80147edff85c07410803554fa6100018a0d54fa6100884805e91deae9ff'],
  // Amy only. Negate the native multiplier when the extra checkbox is checked.
  [0x2b47b, 'e8018b1700'],
  [0x1a3f81, 'd9410c803d54fa6100007402d9e0c3'],
].map(([pos,hex]) => [pos,Buffer.from(hex,'hex')]);
// Keep the previous layout recognizable for migration from the original Amy Y patch.
const menu = previousMenu.filter(([p]) => ![0x230,0x2d0,0x1f0a58,0x1a3f3f,0x1a3f00].includes(p));
menu.push(
  [0x230,Buffer.from('c92f1a00','hex')],
  [0x2d0,Buffer.from('702a0000','hex')],
  [0x1f0a58,Buffer.from('Invert Amy Y\0','ascii')],
  // Place the label at x+56 and its checkbox at x+36. Restore x before Presets.
  ...previousMenu.filter(([p])=>p===0x1a3f3f || p===0x1a3f00).map(([p,data])=>{
    const code = Buffer.from(data);
    code[p===0x1a3f3f ? 9 : 23] = p===0x1a3f3f ? 56 : 36;
    return [p,code];
  }),
);

// The previous build scaled every background at the shared bitmap draw.
// Recognize that exact layout for migration, including the old section size.
const previousBackdrop = [
  [0x4dd09,Buffer.from('e982621500','hex')],
  [0x1a3f90,Buffer.from([
    '8b51188b0985c9742f51',                // Skip empty backgrounds, save bitmap.
    'ffb214090000ffb2100900006a006a00',    // Destination rectangle on stack.
    '89e06a0050ff31',                     // Raster, rectangle, zero (black).
    'e8ca3ff6ff',                         // 507f80 clears the entire current target.
    'e8b542f6ff',                         // 508270 draws the scaled background.
    '83c41c5985c07505e9d7f9fbffc3',       // Restore stack and fallback to 56399f.
  ].join(''),'hex')],
];
const previousLayout = [...menu,...previousBackdrop];
const backdrop = [
  // The prelude has independent navigation. Only its artwork fills the viewport.
  [0x28280,Buffer.from('e80bbd1700','hex')],
  previousBackdrop[1],
  // Interactive screens have slots painted into the bitmap. Clear to black,
  // then tail-call the original draw with its original owner and coordinates.
  [0x3b82d,Buffer.from('e89e871600','hex')],
  [0x42ac9,Buffer.from('e802151600','hex')],
  [0x1a3fd0,Buffer.from('516a006a006a00e8a43ff6ff83c40c59e9249deaff','hex')],
];
const layout = [...menu.filter(([p])=>p!==0x230),[0x230,Buffer.from('e52f1a00','hex')],...backdrop];
const legacy = [[0x2b47b, Buffer.from('d9410cd9e0','hex')]];
const flag = 0x1f0a54;

// Keep the legacy menu bytes identifiable for upgrades. Replace only reads
// of the Amy flag in that menu and the exploration input handler.
const preferenceHooks = [
  [0x1a3f29,'e8d201000090'], // checkbox initialization
  [0x1a3f73,'e8a801000090'], // after toggle, before updating the checkmark
  [0x1a3f81,'e9ba010000'],   // look input even without opening settings
].map(([pos,hex])=>[pos,Buffer.from(hex,'hex')]);
const preference = [
  [0x258,Buffer.from('80020000','hex')], // _rwcseg virtual size, within existing RX padding
  [0x1a4100,Buffer.from('e85b0000008a0d54fa6100c3','hex')],
  [0x1a4120,Buffer.from('60bd01000000e855000000618a0d54fa6100c3','hex')],
  [0x1a4140,Buffer.from('e81b000000d9410c803d54fa6100007402d9e0c3','hex')],
  // Load at most once per process. 61fa55 is the byte beside the Amy flag.
  [0x1a4160,Buffer.from('803d55fa6100007510c60555fa6100016031ede80800000061c3','hex')],
  // EBP = 0 load, 1 save. Preserve callers' registers using pushad above.
  [0x1a4180,Buffer.from([
    '81ec4001000089e76804010000576a00ff1508525a00', // GetModuleFileNameA
    '83f80b0f829d0000003def0000000f8792000000', // require room for suffix
    '8d5407f6807aff5c0f8584000000', // verify slash before zanthp.exe
    '6a206860425a0052ff15e4515a00', // lstrcpynA
    '6a0068800000026a036a006a016800000080', // open existing for read
    '85ed740fc7042400000040c744240c04000000', // OPEN_ALWAYS for write
    '57ff158c515a0083f8ff744589c6', // CreateFileA, retain session value on error
    '6a008d4704506a01575685ed7411', // one byte, synchronous
    'a054fa610004308807ff159c515a00eb1d', // WriteFile ASCII 0 or 1
    'ff15a0515a0085c07413837f0401750d', // ReadFile, check byte count
    '8a072c303c017705a254fa6100', // ignore invalid values
    '56ff1538525a0081c440010000c3', // CloseHandle, release local storage
  ].join(''),'hex')],
  [0x1a4260,Buffer.from('..\\Configs\\InvertAmyY.cfg\0','ascii')],
];
const persistentLayout = [...layout.map(([pos,data])=>{
  const code = Buffer.from(data);
  for (const [at,hook] of preferenceHooks) {
    if (at>=pos && at+hook.length<=pos+code.length) hook.copy(code,at-pos);
  }
  return [pos,code];
}),...preference];

// Steam 743506 display profile, independently applied alongside Amy Y.
// https://github.com/MaximBigun/Zanzarah-Steam-Fixer-Path/tree/28a6f0af3053c79d5a6b2c2903ad404bb9f4f817
const focus = [[0x34ef, Buffer.from('c60521f45e0000','hex')]];
const hud = [
  [0x1a5fcc,0.75], [0x1a60ac,0.65], [0x1a6e6c,0.71], [0x1a7278,0.72],
  [0x1a727c,0.68], [0x1a7290,0.725], [0x1a7294,0.685], [0x1a72ac,0.69],
].map(([pos,scale]) => {
  const data = Buffer.alloc(4);
  data.writeFloatLE(scale * (4/3) / (16/9));
  return [pos,data];
});

// Steam 743506 only. The FOV section has one mapped page, with the original
// FOV routine in its first 256 bytes. Extend its virtual size within that page.
// Offsets in this block are relative to VA 640000, file offset 211000.
const uiCode = Buffer.alloc(0x200);
// Set the active viewport for this draw only and forward to the black underlay.
uiCode.write([
  '8b4118',           // mov eax, dword ptr [ecx + 0x18]
  'a368fa6100',       // mov dword ptr [0x61fa68], eax
  'e9c33ef6ff',       // jmp 0x5a3fd0
].join(''), 0x0, 'hex');
// Draw the software cursor before releasing the viewport.
uiCode.write([
  'e82022deff',       // call 0x422345
  'c70568fa610000000000',// mov dword ptr [0x61fa68], 0
  'c3',               // ret
].join(''), 0x20, 'hex');
// After native cursor input, inverse-map settings coordinates before hit tests and dragging.
uiCode.write([
  'ff742404',         // push dword ptr [esp + 4]
  'e86022deff',       // call 0x4223a9
  '813eac645a00',     // cmp dword ptr [esi], 0x5a64ac
  '753e',             // jne 0x64018f
  '83be0001000001',   // cmp dword ptr [esi + 0x100], 1
  '7735',             // ja 0x64018f
  '8b4e48',           // mov ecx, dword ptr [esi + 0x48]
  '8b8110090000',     // mov eax, dword ptr [ecx + 0x910]
  'd1e8',             // shr eax, 1
  '8b9114090000',     // mov edx, dword ptr [ecx + 0x914]
  '85d2',             // test edx, edx
  '7e20',             // jle 0x64018f
  '53',               // push ebx
  '89d3',             // mov ebx, edx
  '89c1',             // mov ecx, eax
  '8b465c',           // mov eax, dword ptr [esi + 0x5c]
  'e816000000',       // call 0x640192
  '89465c',           // mov dword ptr [esi + 0x5c], eax
  '89d9',             // mov ecx, ebx
  'd1e9',             // shr ecx, 1
  '8b4660',           // mov eax, dword ptr [esi + 0x60]
  'e807000000',       // call 0x640192
  '894660',           // mov dword ptr [esi + 0x60], eax
  '5b',               // pop ebx
  'c20400',           // ret 4
  '29c8',             // sub eax, ecx
  '01d8',             // add eax, ebx
  '69c0e0010000',     // imul eax, eax, 0x1e0
  '99',               // cdq
  'f7fb',             // idiv ebx
  '2de0010000',       // sub eax, 0x1e0
  '01c8',             // add eax, ecx
  'c3',               // ret
].join(''), 0x40, 'hex');
// Scale both edges of each raster around the viewport center. Native draw outside settings.
uiCode.write([
  'a168fa6100',       // mov eax, dword ptr [0x61fa68]
  '85c0',             // test eax, eax
  '7475',             // je 0x64027e
  '83b81409000000',   // cmp dword ptr [eax + 0x914], 0
  '7e6c',             // jle 0x64027e
  '55',               // push ebp
  '89e5',             // mov ebp, esp
  '83ec10',           // sub esp, 0x10
  '56',               // push esi
  '57',               // push edi
  '53',               // push ebx
  '8b9814090000',     // mov ebx, dword ptr [eax + 0x914]
  '8bb810090000',     // mov edi, dword ptr [eax + 0x910]
  'd1ef',             // shr edi, 1
  '8b7508',           // mov esi, dword ptr [ebp + 8]
  '8b450c',           // mov eax, dword ptr [ebp + 0xc]
  'e84f000000',       // call 0x640283
  '8945f0',           // mov dword ptr [ebp - 0x10], eax
  '8b450c',           // mov eax, dword ptr [ebp + 0xc]
  '03460c',           // add eax, dword ptr [esi + 0xc]
  'e841000000',       // call 0x640283
  '2b45f0',           // sub eax, dword ptr [ebp - 0x10]
  '8945f8',           // mov dword ptr [ebp - 8], eax
  '89df',             // mov edi, ebx
  'd1ef',             // shr edi, 1
  '8b4510',           // mov eax, dword ptr [ebp + 0x10]
  'e82f000000',       // call 0x640283
  '8945f4',           // mov dword ptr [ebp - 0xc], eax
  '8b4510',           // mov eax, dword ptr [ebp + 0x10]
  '034610',           // add eax, dword ptr [esi + 0x10]
  'e821000000',       // call 0x640283
  '2b45f4',           // sub eax, dword ptr [ebp - 0xc]
  '8945fc',           // mov dword ptr [ebp - 4], eax
  '8d45f0',           // lea eax, [ebp - 0x10]
  '6a00',             // push 0
  '50',               // push eax
  '56',               // push esi
  'e8fc7fecff',       // call 0x508270
  '83c40c',           // add esp, 0xc
  '89f0',             // mov eax, esi
  '5b',               // pop ebx
  '5f',               // pop edi
  '5e',               // pop esi
  'c9',               // leave
  'c3',               // ret
  'e97da5eaff',       // jmp 0x4ea800
  '29f8',             // sub eax, edi
  '05e0010000',       // add eax, 0x1e0
  '0fafc3',           // imul eax, ebx
  '05f0000000',       // add eax, 0xf0
  '99',               // cdq
  'b9e0010000',       // mov ecx, 0x1e0
  'f7f9',             // idiv ecx
  '29d8',             // sub eax, ebx
  '01f8',             // add eax, edi
  'c3',               // ret
].join(''), 0x100, 'hex');
// Control Configuration calls ShowCursor(1) on every update after hit testing.
// While visible, keep the same input sample as the particles and hit tests.
// When returning from key capture, restore visibility and map the fresh sample.
const previousUiCode = Buffer.from(uiCode);
uiCode.write([
  '803900',           // cmp byte ptr [ecx], 0
  '7403',             // je show
  'c20400',           // ret 4
  'ff742404',         // show: push [esp + 4]
  'e84e20deff',       // call 4222ff
  'e993feffff',       // jmp 640149 (shared inverse transform)
].join(''), 0x1a0, 'hex');
// The cursor bitmap is the only 55d5b1 call returning to 422379. Keep its
// scaled size but use the particle emitter's screen-space tip (55ecf5)
// instead of quantizing the hotspot through 480 logical rows.
const emitterUiCode = Buffer.from(uiCode);
emitterUiCode.write('e84c000000',0x16f,'hex'); // call 6402c0
emitterUiCode.write([
  '817d04f6d55500751e', // raster caller is the single-sprite renderer
  '817d20792342007515', // sprite caller is the cursor draw
  'a1447d5f0085c0740c', // emitter, if initialized
  'd94064db5df0',       // screen X -> rectangle left
  'd94068db5df4',       // screen Y -> rectangle top
  'e9847fecff',         // jmp 508270
].join(''),0x1c0,'hex');
// Keep the entire cursor pass in native screen pixels, including the particles.
// Store the original signed screen point before computing logical hit coordinates.
// 61fa6c..6f is the last four bytes of our data extension.
uiCode.fill(0,0x20,0x30);
uiCode.write('e99b010000',0x20,'hex'); // native pointer draw at 6402c0
uiCode.write('eb65909090909090',0x49,'hex'); // visit 6401b0 before inverse
uiCode.write([
  '813eac645a0075d7', // skip other screens
  '668b465c66a36cfa6100', // screen X
  '668b466066a36efa6100', // screen Y
  'eb83', // resume at 640151
].join(''),0xb0,'hex');
uiCode.write([
  '31c0870568fa610085c00f847520deff', // clear scaling, native path for inactive views
  '5689ceff7618ff761c',              // preserve logical X/Y
  '0fbf056cfa6100894618',            // use physical X
  '0fbf056efa610089461c',            // use physical Y
  'e85320deff',                      // native particle and pointer draw
  '8f461c8f46185ec3',                // restore logical X/Y and return
].join(''),0x1c0,'hex');
function callAt(offset, target) {
  const data = Buffer.alloc(5);
  data[0] = 0xe8;
  data.writeInt32LE(target - (0x400000 + offset + 5),1);
  return data;
}
// Steam 743506. Replace the mouse press query only at menu dispatch sites.
// Every destination is an existing button ID, sent through its native switch.
// Never turn an arbitrary empty hit into a click on the main menu or in combat.
const backSites = [
  // query, control ID, owner register (push esi unless specified)
  [0x3247c,1],          // map
  [0x422d2,0x6005],     // controls and audio/video, after key capture
  [0x53055,0x9053],     // game options, cancel
  [0x55ed4,0x7004], [0x56c43,0x7004,0x53], [0x574df,0x7004], // multiplayer Back
  [0x59091,0x3005],     // join/create
  [0x5d806,0x5101],     // fairy name, cancel
  [0x5e105,0x5001],     // rune picker
  [0x5f4c5,0x4001],     // credits
  [0x604bc,0x3005,0x53],// save slots
  [0x6e410,0x6300,0x53],// pause
  [0x6ed93,0x6200], [0x70488,0x6100], [0x74715,0x300], // exploration tabs
];
const backCode = Buffer.from([
  '608b7424208b7c242489cbe8e12ce6ff8844241c', // preserve native left press
  '8b4b046a006a016a006a0089e2528d54241052', // DirectInput keyboard, DIK_ESCAPE
  'e83e36e7ff83c4108038007570', // 417a6a press edge, never repeat on hold
  '807c241c000f84c3000000837e18000f85b9000000', // leave existing hits alone
  '8b46048b88100900008b9014090000d1f9d1fa', // viewport center
  '8b465c8b5e6029c829d3b980020000bae0010000', // native cursor after UI inverse map
  '81ff01510000740881ff015000007510', // smaller dialogs use their actual bitmap
  '8baeb400000085ed74788b4d0c8b5510',
  '89cdd1fd01e839c8730a89d5d1fd01eb39d3725e', // half-open centered rectangle
  '81ff00630000751083be6801000000742fbf05630000eb28', // quit prompt -> No
  '817c2428c1044600751e83bed4000000007407bf09300000eb0e', // delete -> Cancel
  '83bec8000000007405bf06300000', // launch -> Cancel
  '8d4e1c57e87c41edff85c0741180780c00740b', // require a visible native button
  '897e14894618c644241c016183c408c3', // update hit ID and pointer together
].join(''),'hex');
const navigationLayout = [
  ...persistentLayout.filter(([pos])=>pos!==0x258),
  [0x258,Buffer.from('10050000','hex')], // _rwcseg, within original RX page
  [0x1a4400,backCode],
];
backSites.forEach(([site,id,owner=0x56],index)=>{
  const at=0x1a4300+index*12;
  const entry=Buffer.from([0x68,0,0,0,0,owner,0xe9,0,0,0,0]);
  entry.writeUInt32LE(id,1);
  entry.writeInt32LE(0x1a4400-at-entry.length,7);
  navigationLayout.push([site,callAt(site,0x400000+at)],[at,entry]);
});

// Startup Menu (dialog 123). Let WM_INITDIALOG finish populating devices,
// tabs and saved settings. After SetFocus, activate only the native Start
// button (EBX=1198). Shift leaves the dialog available for configuration.
// No synthetic keyboard input, external window lookup or translated strings.
const launchLayout = [
  ...navigationLayout.filter(([pos])=>pos!==0x258),
  [0x258,Buffer.from('40050000','hex')],
  [0x11078,Buffer.from('e99334190090','hex')],
  [0x1a4510,Buffer.from([
    '6a10ff1510535a006685c07816', // GetAsyncKeyState(VK_SHIFT), high bit
    '53ff7508ffd685c0740c',       // GetDlgItem(dialog,Start), leave open if absent
    '6a006a0068f500000050ffd7',   // SendMessageA(Start,BM_CLICK,0,0)
    '5f31c05ee950cbe6ff',         // original return through 41108c
  ].join(''),'hex')],
];

// Additional F press only for Amy and the two world interaction checks.
// Keep the original Use/Magic binding, battle input and Q/E selection intact.
// Skip the shortcut when input is disabled or F already has a custom binding.
const interact = [
  ...[0x280a8,0x2814f,0x2b40b].map(pos=>[pos,callAt(pos,0x5a4280)]),
  [0x1a4280,Buffer.from([
    '51ff742408e80f2ee6ff5984c07544', // check configured slot 6 first
    '80791000743e83790c1d7538',       // input enabled, 29 native bindings
    '8b51086a1d58833a007506837a0821742a83c20c4875ef', // scan keyboard conflicts
    '8b49046a006a216a006a0089e2528d54241052', // keyboard, DIK_F
    'e8a037e7ff83c4108038000f97c0c2040030c0c20400', // native press edge, ret 4
  ].join(''),'hex')],
];

// Advance the Next screen after the native intro-ready check and first draw
// setup. Use its own cursor cleanup and fade completion (state 0x0e).
// Main menu End (3004) requests the same state as credits End (4000).
const skipScreens = [
  [0x62475,Buffer.from('5beb17','hex')], // pop ebx, jump to 46248f
  [0x6249a,Buffer.from('01000000','hex')], // one millisecond transition
  [0x61bf3,Buffer.from([0x0f])], // bypass exit credits only
];

const previousUiCalls = [
  [0x42ac9,0x5a3fd0,0x640100], [0x42ad9,0x422345,0x640120],
  [0x4318f,0x4223a9,0x640140],
  ...[0x15d5f1,0x15dc6d,0x1639b6].map(pos=>[pos,0x4ea800,0x640200]),
];
const uiCalls = [...previousUiCalls, [0x422c2,0x4222ff,0x6402a0]];
function scaleSettings(image, restore) {
  if (image.length < 0x212000 || image.toString('ascii',0x318,0x31f) !== '.fovfix' ||
      image.readUInt32LE(0x324)!==0x240000 || image.readUInt32LE(0x32c)!==0x211000 ||
      image.readUInt32LE(0x320)!==(restore ? 0x300 : 0x100)) return;
  const region = image.subarray(0x211100,0x211300);
  const previous = restore && region.equals(previousUiCode);
  const calls = previous ? previousUiCalls : uiCalls;
  const emitter = restore && region.equals(emitterUiCode);
  if ((!previous && !emitter && !region.equals(restore ? uiCode : Buffer.alloc(uiCode.length))) ||
      !calls.every(([p,old,next])=>image.subarray(p,p+5).equals(callAt(p,restore ? next : old)))) return;
  for (const [p,old,next] of calls) callAt(p,restore ? old : next).copy(image,p);
  image.writeUInt32LE(restore ? 0x100 : 0x300,0x320);
  if (restore) region.fill(0);
  else uiCode.copy(region);
}

// Amy's exploration camera (vtable 5a6034) normalizes its direction at
// 431968. Keep the same radius on all axes for the obstruction probe and the
// resolved camera position. Remove only the two extra x87 vertical multiplies.
// Keep pitch limits, pivot height, obstruction distance, ground limit and easing.
// Both axes use the same smoothing, speed, and +/-20 clamp in 42a400.
// Yaw uses 15 degrees per unit at 431bdb. Pitch accumulates radians at
// 4318d8. Reuse space after the skipped pitch threshold for the conversion.
const pitchGain = Buffer.alloc(4);
pitchGain.writeFloatLE(15 * Math.PI / 180);
const equalAxes = [
  [0x2b484,Buffer.from('d95e14eb53','hex')], // store signed Y, bypass +/-2 and x0.7
  [0x31b8c,Buffer.from('eb38','hex')],       // skip second +/-0.5 dead zone
  [0x31b90,pitchGain],
  [0x31c18,Buffer.from('d80d901b4300','hex')], // fmul [431b90]
];
const orbit = [
  [0x31996,Buffer.alloc(6,0x90)], // fmul [5a54fc] (0.5)
  [0x31b21,Buffer.alloc(6,0x90)], // fmul [5a5b84] (0.2)
];

// Steam default binding constructor (406c6d). Slots 2/3 are right/left,
// 18/19 are next/previous. DirectInput mouse button offsets start at 12.
const defaults = [
  [0,0x6ce7,0xc8,0x11], [1,0x6d02,0xd0,0x1f],
  [2,0x6cb2,0xcd,0x20], [3,0x6ccd,0xcb,0x1e],
  [7,0x6f81,14,13], [8,0x6fa0,13,0x39],
  [18,0x6dda,0xd1,0x12], [19,0x6df5,0xc9,0x10],
];
const preset = defaults.map(([,pos,,key])=>[pos,Buffer.from([key])]);
// Control 6015 (Change Spell) reads slot 7, 6016 (Jump/Fly) reads slot 8.
preset.push([0x6f96,Buffer.from([0])]); // Slot 8 switches to keyboard.
const previousPreset = defaults.filter(([slot])=>slot!==8)
  .map(([slot,pos,,key])=>[pos,Buffer.from([slot===7 ? 0x39 : key])]);
previousPreset.push([0x6f77,Buffer.from([0])]);

function modernBindings(bytes, repair=false) {
  const marker = Buffer.from('[ConfigInputBindings]');
  const start = bytes.indexOf(marker);
  const base = start + marker.length + 4;
  const end = base + 29*12;
  if (start<4 || bytes.length < end+20 || bytes.readUInt32LE(start-4)!==marker.length ||
      bytes.readUInt32LE(base-4)!==29 || bytes.readUInt32LE(end)!==16 ||
      bytes.toString('latin1',end+4,end+20)!=='[ConfigInputEnd]') return;
  const matches = (slot,device,key) => {
    const pos = base+slot*12;
    return bytes.readUInt32LE(pos)===device && bytes.readUInt32LE(pos+4)===0 &&
      bytes.readUInt32LE(pos+8)===key;
  };
  if (!matches(6,1,12)) return;
  if (repair) {
    if (!defaults.every(([slot,,,key]) => {
      if (slot===7) return matches(7,0,0x39);
      if (slot===8) return matches(8,1,13);
      return matches(slot,0,key);
    })) return;
  } else {
    if (!defaults.every(([slot,,old])=>matches(slot,slot===7 || slot===8 ? 1 : 0,old))) return;
    for (let slot=0;slot<29;slot++) {
      if (defaults.some(([id,,,key])=>id!==7 && matches(slot,0,key))) return;
    }
  }
  const out = Buffer.from(bytes);
  for (const [slot,,,key] of defaults) {
    out.writeUInt32LE(slot===7 ? 1 : 0,base+slot*12);
    out.writeUInt32LE(key,base+slot*12+8);
  }
  return out;
}

// Optional Overhaul for Steam 743506. The UI renderer and its data remain
// installed independently. Use the same one-byte preference routine as Amy Y,
// with its own path, flag (61fa56) and one-shot startup state (61fa57).
const display = [...layout.filter(([p])=>p===0x230 || p===0x2d0),...backdrop];
const slotPreference = Buffer.from(preference.find(([p])=>p===0x1a4180)[1]);
slotPreference.writeUInt32LE(0x5a4880,0x3b);
for (const offset of [0x88,0xb1]) slotPreference.writeUInt32LE(0x61fa56,offset);
const redirects = new Map([
  [0x3f971,0x5a4540], [0x3fa0d,0x5a4560], [0x3fae9,0x5a4580],
  [0x422ee,0x5a45e0], [0x604bc,0x5a4700],
]);
function jumpAt(pos,target) {
  const branch=callAt(pos,target);
  branch[0]=0xe9;
  return branch;
}
const startupLayout = [
  ...launchLayout.map(([p,data])=>{
    if (p===0x258) return [p,Buffer.from('e0080000','hex')];
    if (!redirects.has(p)) return [p,data];
    const branch=Buffer.from(data);
    branch.writeInt32LE(redirects.get(p)-0x400005-p,1);
    return [p,branch];
  }),
  [0x3fb2f,jumpAt(0x3fb2f,0x5a45c0)],
  [0x61bcb,callAt(0x61bcb,0x5a4620)],
  // Pause 6302 (xPrg) goes directly to the native save-and-exit path.
  // Leave xGam (6301), the main menu and all other confirmation IDs alone.
  [0x6e547,Buffer.from('00e54600','hex')],
  // Repeat the checkbox constructor below Amy Y, ID 6091. Restore the
  // original x and y before constructing Presets. Save on each toggle.
  [0x1a4540,Buffer.from('803d50fa6100910f8566f9ffffbea0485a00e92bb4e9ff','hex')],
  [0x1a4560,Buffer.from('803d50fa6100910f8566f9ffffe975f9ffff','hex')],
  [0x1a4580,Buffer.from('803d50fa6100910f8573f9ffff8b4dc86891600000e8cf40edff85c074098a0d56fa61008848058b45bc059001000068b157ef41e97bb5e9ff','hex')],
  [0x1a45c0,Buffer.from('c60550fa6100918345c0148345e410e983b3e9ff','hex')],
  [0x1a45e0,Buffer.from('3d916000000f8563f9ffff8d4e1c50e87540edff85c00f84a2e3e9ff803556fa61000160bd01000000e892010000618a0d56fa6100e95ff9ffff','hex')],
  // Main menu input: run once, honour Ctrl, check Save/_0000.dat for
  // the Funatics signature before requesting the normal slot screen (5).
  [0x1a4620,Buffer.from([
    '803d57fa6100000f85c42ae6ffc60557fa6100016031ede864010000803d56fa6100010f858b000000',
    '6a11ff1510535a006685c0787e6a0068800000006a036a006a01680000008068c0485a00ff158c515a0083f8ff745c',
    '89c783ec1089e36a008d430c506a0c5357ff15a0515a0089c557ff1538525a0085ed7435837b0c0c752f833b',
    '08752a817b0446756e617521817b0874696373751883c410c60557fa61000261c786b00000000500000031c0c383c41061e9172ae6ff',
  ].join(''),'hex')],
  // Slot screen input: consume the request before calling the native slot
  // lookup. Follow 461063's existing-save branch only, never New Game.
  // Return to main (14) if the native slot record is missing or empty.
  [0x1a4700,Buffer.from([
    '803d57fa6100020f856bfcffffc60557fa6100016a008d8b00010000e838fbedff85c0744280783000743c',
    '6a008b4b0ce8d1c5e7ff8b4b0ce8c1c8e7ff8b4b0ce868c7e7ff6a008d8b00010000e807fbedff508b4b0ce8',
    '12fde7ffc783b000000007000000eb0ac783b00000000e00000089d9e8ccbbebff31c0c3',
  ].join(''),'hex')],
  [0x1a47a0,slotPreference],
  [0x1a4880,Buffer.from('..\\Configs\\AutoLoadSlot1.cfg\0')],
  [0x1a48a0,Buffer.from('Auto-load slot 1\0')],
  [0x1a48c0,Buffer.from('..\\Save\\_0000.dat\0')],
];
// Steam 743506 supplement for the verified Overhaul 1.0 package. Grow
// _rwcseg within its existing raw page, after the optional Tools renderer.
const keyboardUX = [
  [0x258,Buffer.from('000c0000','hex')],
  // Query native press edges once per page. Return Esc (1), Enter (28) or 0.
  [0x1a4a00,Buffer.from([
    '516a006a016a006a008b4c24108b490489e2528d54241052e84d30e7ff',
    '8038008b442408750e83f8017507c64424081cebd731c083c41059c3',
  ].join(''),'hex')],
  // Item receipt: use the same sound and completion as button 1.
  [0x62d42,jumpAt(0x62d42,0x5a4a40)],
  [0x1a4a40,Buffer.from('e8bbffffff85c00f850ce3ebffe89f26e6ffe9f0e2ebff','hex')],
  // Story panel only, after text reveal. Keep mouse priority. Native mode
  // [esi+fc] selects End (1), Yes/No (2/3), or Next (4). Verify visibility.
  [0x65194,Buffer.concat([jumpAt(0x65194,0x5a4a60),Buffer.alloc(5,0x90)])],
  [0x1a4a60,Buffer.from([
    '807dff000f853407ecff8b4b08e88effffff85c00f84370eecff',
    '8b96fc00000085d2741983fa02741983fa010f851f0eecff',
    '83f8010f94c083c002eb086a0158eb036a04588945f8508d4b1ce8b83bedff',
    '85c00f84f80decff80780c000f84ee0decffe9d606ecff',
  ].join(''),'hex')],
  // Normal movement branch only. In London (2800/2801), held left/right
  // Shift selects the outdoor modifier for this frame. Keep the scene intact.
  [0x1f9ad,Buffer.concat([callAt(0x1f9ad,0x5a4ae0),Buffer.from([0x90])])],
  [0x1a4ae0,Buffer.from([
    '608b43088b80ec0400002df00a000083f801773d8bb318010000807e10007431',
    '6a2a6a006a008b4e0489e252e8322fe7ff85c07f0e807c2408367412c644240836ebe3',
    '83c40c61d905a05d5a00c383c40c61d9838c020000c3',
  ].join(''),'hex')],
];
// All notification types share one 100px strip. Its borders, icon and
// text follow [ebx+c4]. Both button paths halve the supplied height to
// center the button and cursor on the lower edge of the strip.
const bannerTop = 24;
const bannerAnchor = Buffer.alloc(4);
bannerAnchor.writeUInt32LE(2 * (bannerTop + 100));
const notificationUX = [
  [0x2b7b0,Buffer.from([0x6a,bannerTop,0x5a,0x90])], // push top / pop edx
  ...[[0x2b90e,0xb9],[0x2ccb8,0xb8]].map(([pos,opcode])=>[
    pos,Buffer.concat([Buffer.from([opcode]),bannerAnchor,Buffer.from([0x90])]),
  ]),
];
// Use the existing Tab slot (27) instead of Enter (21) in exploration
// and on the open inventory tabs. Leave dialogue and battle input alone.
const inventoryUX = [0x27d6d,0x27f0f].map(pos=>[pos,Buffer.from([27])]);
const ux = [...startupLayout.filter(([p])=>!display.some(([at])=>at===p)),
  ...interact,...skipScreens,...preset,...orbit,...equalAxes];
// Package only the UX delta. Never execute arbitrary offsets or code from a mod.
const overhaul = Buffer.from(JSON.stringify({
  build:743506,version:1,patches:ux.map(([p,data])=>[p,data.toString('hex')]),
})+'\n');

// Optional Modding Tools for Steam 743506. Call the verified renderer after
// settings widgets, before the software cursor. Only consume modal input.
// 61fa70 caches ZanFrame (1 means unavailable). Resolve beside zanthp.exe.
const toolsLayout = [
  [0x258,Buffer.from('000a0000','hex')],[0x2d0,Buffer.from('742a0000','hex')],
  [0x422cc,Buffer.concat([jumpAt(0x422cc,0x5a4900),Buffer.from([0x90])])],
  [0x42ad1,callAt(0x42ad1,0x5a4940)],
  [0x1a4900,Buffer.from('833d70fa6100017616606a0056ff1570fa610083c40885c0610f857fe0e9ff8b8e0c010000e9a8d9e9ff','hex')],
  [0x1a4940,Buffer.from([
    'e8903dedff60833d70fa610000756ac70570fa61000100000081ec2001000089e7',
    '6804010000576a00ff1508525a0083f80b723f3dfa00000077388d5407f6807aff5c752e',
    '6a1068e0495a0052ff15e4515a0057ff1580515a0085c0741568f0495a0050ff1504525a00',
    '85c07405a370fa610081c420010000833d70fa610001760c6a0156ff1570fa610083c40861c3'
  ].join(''),'hex')],
  [0x1a49e0,Buffer.from('ZanBridge.dll\0')],[0x1a49f0,Buffer.from('ZanFrame\0')],
];

// UI Upscale 1.0, Steam 743506 only. Separate filenames keep the actual
// localization, modding tools and low-resolution sprite sheets intact.
const hdFiles = [
  ['ZBG000T',1920,1440], ['ZBG001T',1920,1440],
  ['ZBT000',5108,81,20], ['ZBT001',4410,103,40],
  ['ZBT002',4194,103,41], ['ZSL000',951,67,7],
];
async function detectUpscale(root) {
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const file = name => path.join(root,'Resources','Bitmaps',name+'.BMP');
  async function check(name,w,h,frames) {
    const f = await fs.open(file(name),'r');
    try {
      const row = (w*3+3)&~3;
      if ((await f.stat()).size !== 54+row*h) return false;
      const buf = Buffer.alloc(54);
      if ((await f.read(buf,0,54,0)).bytesRead!==54 || buf.toString('ascii',0,2)!=='BM' ||
          buf.readUInt32LE(10)!==54 || buf.readUInt32LE(18)!==w || buf.readUInt32LE(22)!==h ||
          buf.readUInt16LE(28)!==24 || buf.readUInt32LE(30)!==0) return false;
      if (!frames) return true;
      const markers=Buffer.alloc(row);
      if ((await f.read(markers,0,row,54+row*(h-1))).bytesRead!==row) return false;
      const scale=h===81 ? 2 : 3;
      let start=0, count=0;
      for(let x=0;x<w;x++) if(markers[x*3]) {
        if((x+1)%scale!==0 || x+1-start>=1024) return false;
        start=x+1;
        count++;
      }
      return count===frames && start===w;
    } finally { await f.close(); }
  }
  try {
    for(const [name,w,h,n] of hdFiles) {
      if(n && !await check(name+'M',w,h)) return;
      if(!await check(n ? name+'T' : name,w,h,n)) return;
    }
    // Preserve unrecognized title translations. Never infer game text from OS locale.
    let title='zhd000';
    try {
      const original=file('FRM000');
      if((await fs.stat(original)).size>3000000) return 'art';
      const sha=require('node:crypto').createHash('sha256').update(await fs.readFile(original)).digest('hex');
      if(sha==='8326f389bf132fb51930a8452af775d305afe4141061b122be25ce944839f77b') title='zhd001';
      else if(sha!=='2502dad2b51422b9e6723b827777fc6056de9ef471bfc39385cf0c0182cf8653') return 'art';
    } catch(err) { if(err.code!=='ENOENT') return 'art'; }
    return await check(title.toUpperCase(),2560,1440).catch(()=>false) ? title : 'art';
  } catch { return undefined; }
}

// The constructor wrapper restores logical record sizes after RenderWare creates
// the HD subrasters. The sprite draw reuses the existing 640283 edge transform.
// The background uses a centered 4:3 destination. Never modify hit tests.
// Generated by ZanZarah/UIUpscale/renderer.py. Address 640300 is file 211300.
const hdCode=Buffer.from([
  // VA 640300
  'ba02000000eb19000000000000000000ba03000000eb090000000000000000005389d3ff74240cff74240ce818cff1ff508b48048b04243b480873198b410831d2f7f38941088b410c31d2f7f389410c83c114ebdf585bc208'.padEnd(256,'0'),
  // VA 640400
  '8b0d68fa610085c90f8472feffff8b44240481780c800700000f8561feffff817810a00500000f8554feffff8b91140900005289d0c1e00231d26a0359f7f1508b0d68fa61008b911009000029c2d1fa6a0052e92801'.padEnd(256,'0'),
  // VA 640500
  '8b4424048b50108b4e0483fa50751183790c280f85e7fdffffba02000000eb2983fa66750c83790c220f85d1fdffffeb1383fa420f85c6fdffff83790c160f85bcfdffffba0300000089d18b400c31d2f7f18b5604ff720c50ff742414ff742414eb1d'.padEnd(256,'0'),
  // VA 640600
  '8b0d68fa610085c9747653578b99140900008bb910090000d1ef8b442408e8e0fdffff8744240803442410e8d3fdffff2b4424088944241089dfd1ef8b44240ce8befdffff8744240c03442414e8b1fdffff2b44240c894424145f5beb22'.padEnd(256,'0'),
  // VA 640700
  '89e06a0050ff74241ce8627decff83c41c8b442404c3'.padEnd(256,'0'),
  // VA 640800
  ''.padEnd(256,'0'),
].join(''),'hex');
const hdRedirects=[
  [0x3564c,0x55d248,0x640300],[0x3567b,0x55d248,0x640310],
  [0x356aa,0x55d248,0x640310],[0x356d9,0x55d248,0x640310],
  [0x15d5f1,0x640200,0x640400],[0x15dc6d,0x640200,0x640400],
  [0x1639b6,0x640200,0x640380],
];
function upscale(image, restore, title) {
  if(image.length<0x212000 || image.toString('ascii',0x318,0x31f)!=='.fovfix' ||
     image.readUInt32LE(0x320)!==(restore?0x600:0x300) ||
     !image.subarray(0x211100,0x211300).equals(uiCode)) return;
  if(restore) {
    title=image.toString('ascii',0x1c8244,0x1c824a);
    if(title==='frm000') title='art';
  }
  if(!['zhd000','zhd001','art'].includes(title)) return;
  const changes=[
    [0x211300,Buffer.alloc(hdCode.length),hdCode],
    ...hdRedirects.map(([p,from,to])=>[p,callAt(p,from),callAt(p,to)]),
    [0x1c8b7c,Buffer.from('mno001t\0mno000t\0'),Buffer.from('zbg001t\0zbg000t\0')],
  ];
  if(title!=='art') changes.push([0x1c8244,Buffer.from('frm000'),Buffer.from(title)]);
  for(const [i,name] of ['sld000','btn002','btn001','btn000'].entries()) {
    const to=name.replace('sld','zsl').replace('btn','zbt');
    for(const [j,end] of ['t','m'].entries())
      changes.push([0x1c8a4c+16*i+8*j,Buffer.from(name+end),Buffer.from(to+end)]);
  }
  if(!changes.every(([p,from,to])=>image.subarray(p,p+from.length).equals(restore?to:from))) return;
  for(const [p,from,to] of changes) (restore?from:to).copy(image,p);
  image.writeUInt32LE(restore?0x300:0x600,0x320);
  return title;
}

// Local UI Upscale 2.0. Only select a language when all loose source sheets
// match it. Unknown replacements keep the legacy renderer and their own art.
async function detectFullUI(root) {
  const fs=require('node:fs/promises'),path=require('node:path');
  const folder=path.join(root,'Resources','Bitmaps');
  const digest=b=>require('crypto').createHash('sha256').update(b).digest('hex');
  async function bytes(name,limit) {
    const file=path.join(folder,name);
    if((await fs.stat(file)).size>limit) throw Error('UI asset size');
    return fs.readFile(file);
  }
  try {
    const data=await bytes('ZUI2.json',100000);
    if(!['93ada2ec929b491cb59335812d22f911ee530004b62bfdc686f9c679206c9e78',
      '8f6b5290ec1c75a55903e9f2bf8cc56e2c6702afac4fea6a5788d196a5dbf814'].includes(digest(data)))return;
    const art=JSON.parse(data);
    let lang='z';
    for(const a of art.filter(a=>a.target.startsWith('R'))) {
      for(const [i,sha] of a.source.entries()) {
        try {
          if(digest(await bytes(a.name+(i?'M':'T')+'.BMP',4000000))!==sha)return;
          lang='r';
        } catch(e) { if(e.code!=='ENOENT')throw e; }
      }
    }
    for(const a of art) {
      const localized=art.some(b=>b.name===a.name && b.target.startsWith('R'));
      if(localized && a.target[0]!==lang.toUpperCase())continue;
      for(const [i,sha] of a.outputs.entries()) {
        const suffix=(i?'M':'T')+'.BMP';
        if(digest(await bytes(a.target+suffix,16000000))!==sha)return;
        try {
          if(digest(await bytes(a.name+suffix,4000000))!==a.source[i])return;
        } catch(e) { if(e.code!=='ENOENT'||(localized&&lang==='r'))return; }
      }
    }
    return lang;
  } catch { return undefined; }
}

// Generated by UIUpscale/menu.py. Extend the existing Steam FOV page.
// A menu draw saves the viewport, draws its children and restores the scope.
// Cursor pixels stay physical while all views share logical hit testing.
const menuCode=Buffer.from([
  'ff3568fa61008b4104a368fa61008b01ff50048f0568fa6100c3'.padEnd(128,'0'),
  'ff742404e89131f2ff50b9030000008b400c31d2f7f18b142489420c8b421031d2f7f18b142489421058c204'.padEnd(128,'0'),
  '8b4424048b56048b4a0c8d0c493948100f856afdffff8b400c31d2b903000000f7f18b5604ff720c50ff742414ff742414e9cafdffff'.padEnd(128,'0'),
  ''.padEnd(128,'0'),
  '8b4424048b4e0c8d0c4939480c0f856dfcffff8b4e108d0c493948100f855efcffffff7610ff760cff742414ff742414e94bfdffff'.padEnd(128,'0'),
  ''.padEnd(128,'0'),
  ''.padEnd(128,'0'),
  ''.padEnd(128,'0'),
  ''.padEnd(128,'0'),
  ''.padEnd(128,'0'),
  ''.padEnd(128,'0'),
  ''.padEnd(128,'0'),
].join(''),'hex');
// E4037 cursor only. Keep the physics tick running while idle so live
// particles expire. Compare screen samples before the inverse hit transform.
// The native 2D emitter and its parent both need the current frame rate.
const focusAndHit=Buffer.from('5357518b41048bb810090000d1ef8b98140900008b442410e8e6faffff8944241089dfd1ef8b442414e8d5faffff89442414595f5be9991cdeff0000000000000000000000000000000000000000000029c801d869c0e001000005ef00000099f7fb2de001000001c8c3'.padEnd(256,'0'),'hex');
const cursorTrail=Buffer.from('8379440175738b415885c0746c813800a85a00756483b8ec01000000755b8b500c85d27454813a00ad5a00754cc742403d0ad73dc7803c01000000000000c7821401000000000000833d6cfa6100007428508b461cc1e010668b46183b056cfa6100587414c7803c0100000e000000c78214010000000060418b01ff6004'.padEnd(448,'0'),'hex');
function fullUI(image,restore,lang) {
  if(image.length<0x212000 || image.readUInt32LE(0x320)!==(restore?0x900:0x600))return;
  if(restore)lang=image.toString('ascii',0x1c88d8,0x1c88d9);
  if(lang!=='z' && lang!=='r')return;
  // The intro also reads LOG000 from Textures/Misc. Only retarget the
  // bitmap sheet constructor. Recognize the original 0.0.2 layout on undo.
  const legacyLogo=restore && image.toString('ascii',0x1c8868,0x1c886e)==='zlo000';
  const code=Buffer.from(menuCode);
  if(!legacyLogo)code.write('zlo000t\0zlo000m\0',0x200,'ascii');
  const trail=!restore || image[0x22426]===0xe8;
  if(trail){cursorTrail.copy(code,0x220);focusAndHit.copy(code,0x180);}
  const changes=[
    [0x211600,Buffer.alloc(code.length),code],
    ...(trail?[[0x22426,Buffer.from('8b01ff5004','hex'),callAt(0x22426,0x640820)]]:[]),
    [0x431fa,Buffer.from('8b01ff6004','hex'),jumpAt(0x431fa,0x640600)],
    [0x2111b0,uiCode.subarray(0xb0,0xb8),Buffer.alloc(8,0x90)],
    [0x211151,uiCode.subarray(0x51,0x5a),Buffer.alloc(9,0x90)],
  ];
  const call=(p,old,to)=>changes.push([p,callAt(p,old),callAt(p,to)]);
  if(trail){
    // Native menu focus moves from the widget center to the screen. Match
    // both rounded edges on the inverse pass. Leave 3D camera warps alone.
    for(const p of [0x3c027,0x5f553,0x61e2f,0x62470,0x62964,0x67c92,0x6b12b,0x6b99d])
      call(p,0x422453,0x640780);
    changes.push([0x211192,uiCode.subarray(0x92,0x97),jumpAt(0x240192,0x6407d0)]);
  }
  for(const p of [0x15d5f1,0x15dc6d])call(p,0x640400,0x640680);
  call(0x1639b6,0x640380,0x640700);
  for(const p of [0x2beca,0x32570,0x3b9ad,0x4f9a1,0x5364f,0x55430,0x5d86b,0x5e173,
    0x5f576,0x60fea,0x61db9,0x624c4,0x62ee6,0x640f5,0x6423f,0x643f6,0x64606,
    0x64666,0x64a6d,0x70540,0x71045,0x8636c])call(p,0x422345,0x6402c0);
  // Marked sheets retain the 1.x constructor's logical frame sizes.
  const art=(offset,name,target,mask=false)=>{
    for(const i of mask?[0,8]:[0])changes.push([offset+i,Buffer.from(name),Buffer.from(target)]);
  };
  for(const [site,offset,name,target,mask] of [
    [0x35704,0x1c8a44,'tit000','zti000'],[0x35762,0x1c8a24,'dnd000','zdn000',true],
    [0x35aef,0x1c8908,'wiz000','zwi000'],[0x35b1a,0x1c8900,'itm000',lang+'it000'],
    [0x35b45,0x1c88f8,'spl000','zsp000'],[0x35c91,0x1c8888,'fsp000','zfs000',true],
    [0x35cc0,0x1c8878,'inf000','zin000',true],[0x35cef,0x1c8868,'log000','zlo000',true],
    [0x35d1e,0x1c8858,'cls000',lang+'cl000',true],[0x35d4d,0x1c8848,'cls001',lang+'cl001',true],
    [0x35daa,0x1c8828,'map000','zmp000',true],
    ...[0x35ba6,0x35bd5,0x35c04,0x35c33,0x35c62].map((p,i)=>
      [p,0x1c88d8-16*i,'fnt00'+i,(i===4?'z':lang)+'fn00'+i,true]),
  ]){
    if(name==='log000' && !legacyLogo) {
      changes.push([0x35cd1,Buffer.from('6870885c006868885c00','hex'),Buffer.from('68080864006800086400','hex')]);
    } else art(offset,name,target,mask);
    call(site,0x55d248,0x640310);
  }
  for(const [offset,name,target,sites] of [
    [0x1c8838,'std000','ztd000',[0x35d7b,0x5d8ce]],
    [0x1c9d48,'mnu000','znu000',[0x5547e,0x6f0ed]],
    [0x1ca77c,'mnu001','znu001',[0x6e5b2]],
    [0x1c8364,'map001','zap001',[0x325be]],
    [0x1ca78c,'col000','zol000',[0x706a4]],
    ...[0x72312,0x72366,0x723ba].map((p,i)=>[0x1ca7a4-i*8,'dec00'+i,'zec00'+i,[p]]),
    ...[0x47acf,0x47b20,0x47b71,0x47bc2,0x47c13].map((p,i)=>[0x1c90a4-i*8,'hlp00'+i,lang+'lp00'+i,[p]]),
  ]){
    art(offset,name,target,name==='std000');
    for(const site of sites)call(site,0x5637da,0x640640);
  }
  if(!changes.every(([p,from,to])=>image.subarray(p,p+from.length).equals(restore?to:from)))return;
  for(const [p,from,to] of changes)(restore?from:to).copy(image,p);
  image.writeUInt32LE(restore?0x600:0x900,0x320);
  return lang;
}

// Validate complete patch groups before deployment. The same fingerprints
// allow safe removal after the source mod has been purged from disk.
const groups = [
  {
    "ranges": [
      [
        600,
        4
      ],
      [
        1722880,
        57
      ],
      [
        404802,
        5
      ],
      [
        1722944,
        23
      ],
      [
        414100,
        10
      ],
      [
        1722976,
        104
      ],
      [
        129453,
        6
      ],
      [
        1723104,
        94
      ],
      [
        1723324,
        4
      ],
      [
        173051,
        5
      ],
      [
        1723264,
        52
      ]
    ],
    "sha": "14cb9f8ecc7ad37033af8e05de99156ce23061d042ef2dec2aee35f10b168356",
    "previous": "b8a7b021e6c54ae5eab1e2ab6af7c7d241943297c067c705680b54e9a84fc7ff"
  },
  {
    "ranges": [
      [
        128961,
        5
      ],
      [
        1723200,
        57
      ]
    ],
    "sha": "0ec4a64f8f116aca823e7156cfa7ba4f0466f5683738b884d086a31a38fa7436"
  },
  {
    "ranges": [
      [
        163181,
        1
      ],
      [
        163599,
        1
      ]
    ],
    "sha": "f9d5a339690cbf5f812a570fafd8779d13ab674d33d6596d00577d1017bd3550"
  },
  {
    "ranges": [
      [
        178096,
        4
      ],
      [
        178446,
        6
      ],
      [
        183480,
        6
      ]
    ],
    "sha": "c4a2ac8c789afa96d65da0bebfd1362596aeffafa30735428c0d3f11477d4faa"
  }
];
const sha = data => require('crypto').createHash('sha256').update(data).digest('hex');
function approved(data) {
  return data && (data.equals(overhaul) || sha(data)==='1ff291d09c988e80dd09e00cb82a4d87ccf151a5b92dc04b9487cc9316a002a1');
}
function restoreGroup(image,original,group) {
  const digest=sha(Buffer.concat(group.ranges.map(([at,n])=>image.subarray(at,at+n))));
  if(digest!==group.sha && digest!==group.previous)return false;
  for(const [at,n] of group.ranges)original.copy(image,at,at,at+n);
  return true;
}
function apply(base, flags, modes) {
  const out = Buffer.from(base);
  // The HUD constants are global, so mixed aspect ratios keep the stock HUD.
  if (modes) {
    for (const [pos,data] of focus) data.copy(out,pos);
    if (modes.length === 3 && modes.every(mode => {
      const [w,h] = mode.split('x').map(Number);
      return w*9 === h*16;
    })) for (const [pos,data] of hud) data.copy(out,pos);
  }
  if (flags.labels) for (const [pos,data] of labels) data.copy(out,pos);
  if (flags.menu || flags.display) {
    for (const [pos,data] of display) data.copy(out,pos);
    if (modes?.length === 3 && modes.every(mode=>{
      const [w,h] = mode.split('x').map(Number);
      return w*3>=h*4 && h>=480;
    })) {
      scaleSettings(out,false);
      if(flags.upscale) upscale(out,false,flags.upscale);
    }
  }
  if (flags.menu) {
    const patches = flags.overhaul ?? overhaul;
    if (!approved(patches)) throw Error('Unsupported game build.');
    for (const [pos,hex] of JSON.parse(patches).patches) out.write(hex,pos,'hex');
    out[flag] = Number(!!flags.invert);
  } else if (flags.invert) {
    for (const [pos,data] of legacy) data.copy(out,pos);
  }
  if (flags.tools) for (const [pos,data] of toolsLayout) data.copy(out,pos);
  if (flags.menu) {
    const extra=JSON.parse(flags.overhaul ?? overhaul).groups;
    if(extra) {
      for(const group of extra)for(const [at,hex] of group)out.write(hex,at,'hex');
    } else {
      // Preserve the published 1.0 layout when that version is still installed.
      for(const [pos,data] of [...keyboardUX,...notificationUX,...inventoryUX])data.copy(out,pos);
    }
  }
  if(flags.fullUI && flags.upscale)fullUI(out,false,flags.fullUI);
  return out;
}

function split(current, original) {
  const clean = Buffer.from(current);
  let oldPreset = false;
  const flags = { labels:false, invert:false, menu:false };
  if (original) {
    const full=fullUI(clean,true);
    if(full)flags.fullUI=full;
    const hd = upscale(clean,true);
    if(hd) flags.upscale=hd;
    scaleSettings(clean,true);
    const remove = edits => {
      if (!edits.every(([p,data]) => clean.subarray(p,p+data.length).equals(data))) return false;
      for (const [p,data] of edits) original.copy(clean,p,p,p+data.length);
      return true;
    };
    restoreGroup(clean,original,groups[1]);
    remove(inventoryUX);
    remove(notificationUX);
    if (restoreGroup(clean,original,groups[0]) || remove(keyboardUX)) {
      clean.writeUInt32LE(clean[0x422cc]===0xe9 ? 0xa00 : 0x8e0,0x258);
    }
    if (remove(toolsLayout)) {
      flags.tools = true;
      clean.writeUInt32LE(0x2a70,0x2d0);
      if (clean[0x11078]===0xe9 && clean.readInt32LE(0x11079)===0x193493)
        clean.writeUInt32LE(0x8e0,0x258);
    }
    remove(interact);
    remove(skipScreens);
    remove(equalAxes);
    remove(orbit);
    if (!remove(preset)) oldPreset = remove(previousPreset);
    remove(focus);
    remove(hud);
    flags.labels = remove(labels);
    if (current[flag] <= 1 && (remove(startupLayout) || remove(launchLayout) || remove(navigationLayout) || remove(persistentLayout) || remove(layout) || remove(previousLayout) || remove(previousMenu))) {
      flags.menu = true;
      flags.invert = current[flag] === 1;
      clean[flag] = original[flag];
    } else {
      if (remove(display)) flags.display = true;
      flags.invert = remove(legacy);
    }
  }
  return { clean, flags, oldPreset };
}

// Text database UID, field count, string column and length-prefixed text.
// Only the deployed game UI determines the label language, including overlays.
const probes = new Map([
  [0xc1173521,'Mouse Inversion'], [0x17732521,'Mouse Speed'],
  [0x18ed3121,'Mouse Smoothing'], [0x96021121,'Run forwards'],
  [0x869e1121,'Run backwards'], [0x3c351521,'Jump/Fly'],
]);
function englishUI(bytes) {
  let matches = 0;
  for (const [uid, expected] of probes) {
    const key = Buffer.alloc(16);
    key.writeUInt32LE(uid);
    key.writeUInt32LE(3,4);
    const pos = bytes.indexOf(key);
    if (pos < 0 || pos+20 > bytes.length) continue;
    const length = bytes.readUInt32LE(pos+16);
    if (length < 2 || length > 512 || pos+20+length > bytes.length) continue;
    const value = bytes.toString('latin1',pos+20,pos+20+length).replace(/\0+$/, '').trim();
    if (value.toLowerCase() === expected.toLowerCase()) matches++;
  }
  return matches >= 4;
}

module.exports = { approved, detectFullUI, detectUpscale, overhaul, apply, split, englishUI, modernBindings };


return module.exports;})();
const deployModule=(()=>{const module={};
'use strict';
const fs=require('fs').promises;
const path=require('path');
const { inspect, parse, patch }=resolutionModule;
const controls=controlsModule;
async function read(file) {
  const info = await fs.lstat(file);
  if (!info.isFile() || info.nlink !== 1 || info.size > 64*1024*1024)
    throw Error('Expected a standalone zanthp.exe. Disable mods supplying the executable first.');
  return fs.readFile(file);
}

async function snapshot(root) {
  const file = path.join(root, 'System', 'zanthp.exe');
  const backup = file + '.vortex-resolution.bak';
  const current = await read(file);

  let original;
  try { original = await read(backup); }
  catch (err) { if (err.code !== 'ENOENT') throw err; }
  const { clean, flags, oldPreset } = controls.split(current, original);
  const state = inspect(clean);
  if ((flags.menu || flags.labels || flags.invert) && !state.supported) throw Error('Unsupported game build.');
  if (original && !original.equals(clean)) {
    // Restore only if this backup reproduces the entire active executable.
    const expected = patch(original, state.modes, state.existingFov);
    if (!clean.equals(expected)) throw Error('zanthp.exe has changed outside Vortex. Check the original backup before proceeding.');
  }
  return { file, backup, current, original, state, flags, clean, oldPreset };
}

async function commit(session, next) {
  const { file, backup, current, original } = session;
  await ensureClosed();
  if (original && !(await read(backup)).equals(original)) throw Error('Backup changed. Reopen the dialog.');
  if (!original) await fs.writeFile(backup, current, { flag: 'wx' });
  if (!(await read(backup)).equals(original || current)) throw Error('Backup verification failed.');
  const temp = file + '.vortex-' + require('crypto').randomBytes(8).toString('hex') + '.tmp';
  await fs.writeFile(temp, next, { flag: 'wx' });
  try {
    if (!(await read(temp)).equals(next)) throw Error('Patch verification failed.');
    if (!(await read(file)).equals(current)) throw Error('zanthp.exe changed. Reopen the dialog.');
    await fs.rename(temp, file);
  } finally {
    await fs.unlink(temp).catch(err => { if (err.code !== 'ENOENT') throw err; });
  }
}

// A backup also records that the default layout has already been offered.
// Never replace a user's later choice, even when they return to arrow keys.
async function initializeBindings(root, oldPreset) {
  const file = path.join(root,'Configs','game.cfg');
  const backup = file+'.vortex-bindings.bak';
  const repairBackup = file+'.vortex-bindings-v2.bak';
  let initialized = false;
  let current;
  try {
    try { await fs.lstat(repairBackup); return; }
    catch (err) { if (err.code !== 'ENOENT') throw err; }
    try { await fs.lstat(backup); initialized = true; if (!oldPreset) return; }
    catch (err) { if (err.code !== 'ENOENT') throw err; }
    const info = await fs.lstat(file);
    if (!info.isFile() || info.nlink!==1 || info.size>65536) return;
    current = await fs.readFile(file);
  } catch (err) { if (err.code==='ENOENT') return; throw err; }
  const repaired = oldPreset && controls.modernBindings(current,true);
  if (repaired) return commit({file,backup:repairBackup,current},repaired);
  const next = !initialized && controls.modernBindings(current);
  if (next) await commit({file,backup,current},next);
}

async function hasTools(root) {
  // Keep the installed Tools 1.0 pair compatible during the UI Upscale update.
  // Never mix bridge and renderer files from different builds.
  const legacy = {
    'ZanBridge.dll':'9C75EF014C885E67E2C809FDC72AD0A24B0FC1F15599C4EC798D4E4602441C49',
    'ZanUI.dll':'A46863DCABBF7B5BA87506283AC1A1F51FA5E5AFD0F2ECE539D49127CF63772F',
  };
  const versions = {
    'ZanBridge.dll':'A57BC904836B22A3518352B060C2CB0F955F99E4FF57474BF4D0DEE9BC7A61C2',
    'ZanUI.dll':'6B033F31FB0AB215E1A8A655A31CF760FCF455A77A1E3227495367E982B2D4C2',
  };
  try {
    await fs.access(path.join(root,'Configs','ZanUI','Overview.json'));
    const studio = {
      'ZanBridge.dll':'A1D5767DF862175912D770DA24B53FD1C017A6F57F2F12A145AC1D8416DA8C8A',
      'ZanUI.dll':'44D4F460DD965408EB52D1A3D8118DD0599A82E66605EB41EB56BFC165EAF102',
    };
    let current=true, previous=true, designer=true;
    for (const [name,sha] of Object.entries(versions)) {
      const file = path.join(root,'System',name);
      if ((await fs.stat(file)).size > 1024*1024) return false;
      const hash = require('crypto').createHash('sha256').update(await fs.readFile(file)).digest('hex').toUpperCase();
      current = current && hash === sha;
      previous = previous && hash === legacy[name];
      designer = designer && (hash === studio[name] ||
        (name === 'ZanUI.dll' && ['019683A8D34DDEC2BA5AE031DF54BD6F33B30A37B86F02400A6C3943E1268CE9',
          '1BB3D755B39C362C13DA2D49F3C6094430EC1095A123B3CD29A201860E0951CE'].includes(hash)));
    }
    return current || previous || designer;
  } catch (e) { if(e.code==='ENOENT') return false; throw e; }
}

async function autoFlags(root, invert) {
  let labels = false;
  try {
    const file = path.join(root,'Data','_fb0x02.fbs');
    const info = await fs.stat(file);
    if (info.isFile() && info.size <= 16*1024*1024) labels = controls.englishUI(await fs.readFile(file));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  let overhaul;
  try {
    const file = path.join(root,'Configs','ZanZarah-Overhaul.json');
    if ((await fs.stat(file)).size <= 65536)
      overhaul = await fs.readFile(file);
  } catch (err) { if (err.code !== 'ENOENT') throw err; }
  const menu = !!controls.approved(overhaul);
  return {invert:menu && invert, labels, menu, overhaul, display:true, tools:await hasTools(root),
    upscale:await controls.detectUpscale(root), fullUI:await controls.detectFullUI(root)};
}

// Optional per-install preset, independent of the Vortex profile and UI language.
// Once selected, the in-game video menu controls which slot is active.
async function syncControls(root, purge) {
  const session = await snapshot(root);
  if (!session.state.supported) return;
  if (purge) {
    if (session.original && !session.current.equals(session.original)) await commit(session,session.original);
    return;
  }
  let base = session.clean;
  let modes = session.state.modes;
  const preset = path.join(root,'Configs','ZanZarah-Widescreen.json');
  try {
    modes = parse(JSON.parse(await fs.readFile(preset,'utf8')));
    if (!session.state.existingFov || modes.join() !== session.state.modes.join()) {
      base = patch(session.original || base, modes, true);
    }
  } catch (err) { if (err.code !== 'ENOENT') throw err; }
  const flags = await autoFlags(root,session.flags.invert);
  const next = controls.apply(base, flags, modes);
  if (flags.menu) await initializeBindings(root,session.oldPreset);
  if (!next.equals(session.current)) await commit(session,next);
}

module.exports = syncControls;

return module.exports;})();
return deployModule;
