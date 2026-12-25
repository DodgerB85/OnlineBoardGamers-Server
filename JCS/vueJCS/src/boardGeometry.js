// Board geometry for the printed board JCS/assets/board/game-board.webp.
// All numbers are pixels of that image (viewBox "0 0 4902 2481"); [x, y] pairs, [x, y, w, h] rects.
// Geometry only: no rules. Indices are the Rust engine's (JCS/engine/src), quoted below.
// Not printed on the board, so absent here: policy dial, law deck/passed laws, prison, shipyards,
// workshops, luxuries, elephant border marks, ship spaces, Governor boxes, tower/dome/flag art.
// Points marked "chosen" are free spots picked by eye, not printed spaces (region pieces, sea ships).

export const VIEWBOX = "0 0 4902 2481";
export const BOARD_W = 4902;
export const BOARD_H = 2481;

// data.rs: REGIONS = 8; PUNJAB 0, DELHI 1, BENGAL 2, BOMBAY 3, MARATHA 4, HYDERABAD 5, MYSORE 6, MADRAS 7.
// State: regions[i] { tower, dome, flag, ctrl, unrest, loot_up, ship }.
//  centre  = interior point (elephant head/tail, labels); poly = hit polygon (hand traced, coarse)
//  heart   = printed EIC octagon: loot token (loot_up) / Company control; tower = stack base for tower+dome+flag (chosen)
//  unrest  = first uprising cube, extend to the right (chosen); governor = Governor(i) office holder piece (chosen)
//  army    = army/regiments standing in the region (chosen); a partly built ship (ship) can sit at heart + [100, 0]
export const REGIONS = [
	{ id: 0, name: "Punjab", centre: [2980, 170], heart: [2881, 174], tower: [2990, 70], unrest: [2990, 235], governor: [2840, 60], army: [2880, 290],
		poly: [[2790,0],[3333,0],[3328,47],[3272,78],[3239,144],[3226,189],[3172,261],[3083,298],[3028,328],[2917,353],[2794,389]] },
	{ id: 1, name: "Delhi", centre: [3700, 200], heart: [3976, 131], tower: [3700, 80], unrest: [3680, 300], governor: [3980, 250], army: [3700, 185],
		poly: [[3333,0],[4080,0],[4125,60],[4140,110],[4120,150],[4145,230],[4120,260],[4065,300],[3995,325],[3936,317],[3750,326],[3579,331],[3464,374],[3383,420],[3356,378],[3328,322],[3250,291],[3172,261],[3226,189],[3239,144],[3272,78],[3328,47]] },
	{ id: 2, name: "Bengal", centre: [4350, 330], heart: [4471, 424], tower: [4300, 230], unrest: [4560, 250], governor: [4390, 520], army: [4500, 520],
		poly: [[4080,0],[4902,0],[4902,500],[4750,545],[4670,595],[4610,600],[4540,590],[4470,610],[4400,650],[4325,585],[4280,568],[4150,580],[4090,580],[4105,540],[4080,470],[4075,400],[4068,330],[4065,300],[4120,260],[4145,230],[4120,150],[4140,110],[4125,60]] },
	{ id: 3, name: "Bombay", centre: [3180, 560], heart: [3213, 1019], tower: [3000, 500], unrest: [3250, 500], governor: [3290, 940], army: [3270, 780],
		poly: [[2794,389],[2917,353],[3028,328],[3083,298],[3172,261],[3250,291],[3328,322],[3356,378],[3386,409],[3368,467],[3372,511],[3400,544],[3417,606],[3420,644],[3444,694],[3452,739],[3417,758],[3356,811],[3322,844],[3317,911],[3333,978],[3372,1033],[3417,1100],[3440,1112],[3340,1140],[3200,1145],[3194,1111],[3200,978],[3156,922],[3161,844],[3172,756],[3167,667],[3194,578],[3139,600],[3094,667],[3017,698],[2956,656],[2928,550],[2844,533],[2894,517],[2950,467],[2850,444]] },
	{ id: 4, name: "Maratha", centre: [3800, 600], heart: [3679, 417], tower: [3800, 720], unrest: [3950, 600], governor: [3680, 300], army: [3850, 680],
		poly: [[3370,444],[3383,420],[3464,374],[3579,331],[3750,326],[3936,317],[3995,325],[4065,300],[4068,330],[4075,400],[4080,470],[4105,540],[4090,580],[4150,580],[4280,568],[4325,585],[4400,650],[4375,737],[4312,800],[4262,806],[4225,862],[4175,925],[4112,981],[4050,1010],[4006,1015],[3912,965],[3819,900],[3769,827],[3689,790],[3628,811],[3578,833],[3548,783],[3517,747],[3452,739],[3444,694],[3420,644],[3417,606],[3400,544],[3372,511],[3368,467]] },
	{ id: 5, name: "Hyderabad", centre: [3600, 960], heart: [3491, 1050], tower: [3670, 965], unrest: [3750, 900], governor: [3420, 900], army: [3650, 950],
		poly: [[3452,739],[3517,747],[3548,783],[3578,833],[3628,811],[3689,790],[3769,827],[3819,900],[3912,965],[4006,1015],[4000,1075],[3962,1100],[3900,1137],[3837,1162],[3800,1181],[3790,1200],[3705,1178],[3620,1190],[3562,1200],[3550,1142],[3495,1148],[3440,1112],[3417,1100],[3372,1033],[3333,978],[3317,911],[3322,844],[3356,811],[3417,756]] },
	{ id: 6, name: "Mysore", centre: [3400, 1350], heart: [3306, 1439], tower: [3290, 1310], unrest: [3440, 1560], governor: [3420, 1640], army: [3480, 1500],
		poly: [[3210,1145],[3340,1140],[3440,1112],[3495,1148],[3550,1142],[3562,1200],[3552,1265],[3585,1340],[3642,1370],[3628,1435],[3590,1475],[3590,1530],[3575,1595],[3550,1650],[3510,1700],[3485,1770],[3485,1830],[3468,1810],[3440,1740],[3410,1660],[3360,1590],[3340,1510],[3300,1410],[3290,1350],[3255,1240],[3220,1180]] },
	{ id: 7, name: "Madras", centre: [3680, 1400], heart: [3720, 1706], tower: [3650, 1260], unrest: [3660, 1440], governor: [3600, 1600], army: [3590, 1700],
		poly: [[3562,1200],[3620,1190],[3705,1178],[3790,1200],[3805,1265],[3798,1350],[3805,1470],[3780,1520],[3775,1610],[3755,1670],[3765,1762],[3710,1795],[3650,1780],[3590,1840],[3535,1880],[3495,1850],[3485,1830],[3485,1770],[3510,1700],[3550,1650],[3575,1595],[3590,1530],[3590,1475],[3628,1435],[3642,1370],[3585,1340],[3552,1265]] },
];

// data.rs / board.json: orders, in engine order (region by region, orders in board.json order). State: orders[i]
// { closed, writer, filled }. at = centre of the printed oval (the £ value), r = [rx, ry] oval radii.
export const ORDERS = [
	{ id: "PUN-1", region: 0, at: [3114, 147] },
	{ id: "DEL-A", region: 1, at: [3559, 126] },
	{ id: "DEL-B", region: 1, at: [3460, 279] },
	{ id: "DEL-C", region: 1, at: [3850, 229] },
	{ id: "BEN-A", region: 2, at: [4236, 446] },
	{ id: "BEN-B", region: 2, at: [4553, 636] },
	{ id: "BOM-A", region: 3, at: [3189, 369] },
	{ id: "BOM-B", region: 3, at: [3321, 640] },
	{ id: "BOM-H", region: 3, at: [3143, 840] },
	{ id: "MAR-A", region: 4, at: [3893, 433] },
	{ id: "MAR-B", region: 4, at: [3569, 654] },
	{ id: "MAR-C", region: 4, at: [4060, 793] },
	{ id: "HYD-1", region: 5, at: [3769, 1056] },
	{ id: "MYS-A", region: 6, at: [3389, 1203] },
	{ id: "MYS-B", region: 6, at: [3512, 1383] },
	{ id: "MAD-A", region: 7, at: [3720, 1539] },
	{ id: "MAD-H", region: 7, at: [3822, 1378] },
].map((o) => ({ ...o, r: [55, 65] }));

// action.rs: enum Office { Chairman 0, Trade 1, Shipping 2, Military 3, President(0..2) 4..6 (Bombay, Madras, Bengal),
// GovernorGeneral 7, China 8, Governor(region) 9..16 }, COUNT = 17.
// State: offices[i] { in_play, holder, fatigue }, treasury[i]. box = printed office box [x, y, w, h];
// seat = where the holder's family piece sits (the office's oval on the red ribbon, else as noted below); treasury = printed coin-stack icon; writers = quill-hand icon (presidencies;
// State: writers[0..2] by presidency). Governors have no printed box: seat is the region's governor point. China has no box:
// its seat is the "China (if opened)" ribbon bubble. GovernorGeneral shares the Trade box (caption "Governor General").
const presidencyBox = (x, coin, quill) => ({ box: [x, 1960, 555, 236], seat: [x + 72, 2240], treasury: [coin, 2069], writers: [quill, 2069] });
export const OFFICES = [
	{ name: "Chairman", box: [800, 1880, 497, 314], seat: [870, 2240], treasury: null },
	{ name: "Director of Trade", box: [1365, 1960, 382, 170], seat: [1438, 2240], treasury: [1544, 2069] },
	{ name: "Manager of Shipping", box: [1813, 1960, 381, 236], seat: [1886, 2240], treasury: [1989, 2069] },
	{ name: "Military Affairs", box: [2258, 1960, 370, 236], seat: [2332, 2240], treasury: [2425, 2051] },
	{ name: "President of Bombay", ...presidencyBox(2708, 2868, 3077) },
	{ name: "President of Madras", ...presidencyBox(3328, 3450, 3705) },
	{ name: "President of Bengal", ...presidencyBox(3950, 4087, 4323) },
	{ name: "Governor General", box: [1365, 2130, 382, 66], seat: [1644, 2150], treasury: null },
	{ name: "Superintendent in China", box: [4565, 1990, 150, 145], seat: [4640, 2062], treasury: null },
	...REGIONS.map((r) => ({ name: `Governor of ${r.name}`, box: null, seat: r.governor, treasury: null })),
];

// state.rs: SHIPYARDS etc. are not on the board. Sea zones (data.rs ZONES = 4: 0 West Indian, 1 South Indian,
// 2 East Indian, 3 Superintendent in China). State: company_ships[z], extra_ships[z], ships[i].loc = zone(z).
// poly = open sea, flood-filled from the board image (outer edge of the printed coast shadow, the printed E/S border line,
// panels and the track column as limits), then Douglas-Peucker simplified; W stops at y=756 (north of Gujarat), S leaves the
// China panel corner free. The W/S split is not printed: it drops straight down from the southern tip of Madras (x=3538).
// label/storm = printed letter/icon.
// ships = centre of first ship slot (chosen), then cols per row, step apart, ship icons `size` px.
// Zone 3 is not printed: the China overlay (rulebook "right of the board near the Bengal presidency") is drawn as
// CHINA_PANEL in the sea corner above the Bengal presidency box, only while offices[8].in_play; S stops short of it.
export const CHINA_PANEL = [4190, 1785, 340, 150];
export const ZONES = [
	{ id: "W", name: "West Indian", label: [2922, 1356], storm: [3030, 1289], ships: [2870, 1480], cols: 4, step: 105, size: 95,
		poly: [[2801, 757], [2883, 757], [2892, 764], [2895, 764], [2905, 757], [3122, 757], [3124, 758], [3125, 763], [3121, 767], [3114, 769], [3108, 773], [3096, 785], [3088, 789], [3083, 795], [3084, 808], [3080, 823], [3081, 860], [3089, 880], [3099, 894], [3115, 905], [3120, 906], [3130, 912], [3137, 912], [3142, 917], [3142, 926], [3144, 934], [3155, 960], [3158, 973], [3157, 983], [3150, 988], [3144, 995], [3144, 1008], [3148, 1023], [3149, 1045], [3154, 1056], [3160, 1062], [3168, 1065], [3175, 1072], [3177, 1076], [3177, 1086], [3183, 1112], [3197, 1143], [3204, 1167], [3216, 1187], [3218, 1198], [3222, 1207], [3223, 1221], [3226, 1227], [3239, 1241], [3246, 1257], [3259, 1271], [3263, 1280], [3263, 1288], [3266, 1298], [3275, 1315], [3279, 1331], [3289, 1349], [3289, 1358], [3292, 1369], [3291, 1374], [3286, 1378], [3277, 1379], [3273, 1383], [3271, 1388], [3247, 1411], [3244, 1416], [3243, 1419], [3244, 1470], [3280, 1507], [3326, 1508], [3341, 1520], [3351, 1533], [3363, 1544], [3364, 1555], [3368, 1565], [3382, 1579], [3383, 1582], [3385, 1611], [3391, 1624], [3392, 1640], [3404, 1659], [3411, 1679], [3418, 1687], [3423, 1696], [3433, 1707], [3435, 1732], [3431, 1742], [3431, 1750], [3436, 1769], [3438, 1786], [3445, 1799], [3448, 1811], [3458, 1823], [3465, 1827], [3471, 1833], [3482, 1858], [3487, 1863], [3506, 1874], [3521, 1890], [3527, 1893], [3533, 1899], [3533, 1949], [3530, 1953], [3528, 1954], [2801, 1954], [2797, 1951], [2796, 1949], [2796, 958], [2797, 957], [2796, 762]] },
	{ id: "S", name: "South Indian", label: [4030, 1540], storm: [4090, 1470], ships: [3890, 1640], cols: 6, step: 100, size: 90,
		poly: [[4004, 1114], [4010, 1115], [4010, 1121], [4014, 1125], [4022, 1125], [4026, 1127], [4036, 1139], [4069, 1171], [4516, 1638], [4524, 1647], [4527, 1653], [4527, 1759], [4522, 1764], [4173, 1765], [4169, 1770], [4169, 1949], [4164, 1954], [3973, 1953], [3970, 1950], [3966, 1931], [3959, 1912], [3942, 1894], [3935, 1870], [3928, 1860], [3926, 1847], [3923, 1841], [3908, 1827], [3902, 1815], [3887, 1796], [3869, 1752], [3863, 1747], [3855, 1745], [3850, 1741], [3850, 1737], [3853, 1734], [3857, 1733], [3862, 1727], [3862, 1717], [3867, 1706], [3866, 1696], [3861, 1691], [3851, 1687], [3838, 1688], [3817, 1693], [3813, 1690], [3806, 1678], [3807, 1669], [3813, 1659], [3815, 1652], [3812, 1624], [3809, 1616], [3804, 1612], [3801, 1612], [3795, 1617], [3795, 1619], [3792, 1617], [3793, 1606], [3788, 1596], [3789, 1580], [3785, 1559], [3791, 1554], [3798, 1554], [3803, 1552], [3810, 1544], [3811, 1528], [3807, 1523], [3801, 1522], [3798, 1519], [3797, 1515], [3822, 1476], [3824, 1468], [3824, 1453], [3831, 1449], [3840, 1448], [3857, 1437], [3865, 1429], [3872, 1418], [3878, 1399], [3882, 1395], [3905, 1393], [3913, 1383], [3912, 1371], [3906, 1364], [3899, 1361], [3884, 1361], [3878, 1356], [3868, 1328], [3863, 1321], [3853, 1317], [3843, 1310], [3832, 1306], [3824, 1306], [3819, 1302], [3818, 1277], [3815, 1261], [3811, 1251], [3811, 1241], [3814, 1230], [3814, 1208], [3823, 1193], [3830, 1187], [3843, 1189], [3872, 1189], [3885, 1183], [3900, 1168], [3907, 1147], [3914, 1141], [3947, 1141], [3960, 1134], [3973, 1131]] },
	{ id: "E", name: "East Indian", label: [4344, 1110], storm: [4400, 1050], ships: [4290, 1195], cols: 3, step: 98, size: 90,
		poly: [[4481, 638], [4484, 638], [4487, 641], [4489, 645], [4490, 650], [4492, 653], [4496, 666], [4498, 669], [4499, 677], [4501, 680], [4520, 698], [4521, 698], [4527, 705], [4527, 1628], [4526, 1629], [4522, 1629], [4501, 1609], [4501, 1608], [4479, 1586], [4479, 1585], [4456, 1562], [4456, 1561], [4434, 1539], [4434, 1538], [4412, 1516], [4412, 1515], [4389, 1492], [4389, 1491], [4367, 1469], [4367, 1468], [4345, 1446], [4345, 1445], [4322, 1422], [4322, 1421], [4300, 1399], [4300, 1398], [4018, 1104], [4016, 1099], [4017, 1093], [4018, 1092], [4018, 1086], [4017, 1085], [4017, 1082], [4013, 1075], [4013, 1070], [4015, 1067], [4024, 1059], [4027, 1054], [4034, 1047], [4040, 1044], [4053, 1035], [4083, 1011], [4098, 997], [4103, 989], [4108, 984], [4112, 982], [4122, 974], [4128, 971], [4136, 964], [4150, 958], [4158, 952], [4167, 943], [4171, 932], [4177, 926], [4187, 919], [4196, 910], [4196, 909], [4212, 894], [4224, 877], [4230, 872], [4233, 868], [4237, 866], [4248, 856], [4268, 845], [4279, 835], [4285, 832], [4289, 832], [4296, 828], [4300, 823], [4308, 817], [4317, 813], [4329, 811], [4344, 803], [4353, 801], [4358, 798], [4366, 789], [4372, 777], [4384, 766], [4388, 760], [4389, 752], [4391, 749], [4405, 736], [4409, 729], [4412, 720], [4412, 711], [4411, 710], [4410, 702], [4405, 692], [4405, 686], [4409, 679], [4411, 669], [4416, 664], [4424, 662], [4436, 656], [4451, 655], [4452, 654], [4456, 654], [4457, 653], [4466, 651], [4471, 648]] },
	{ id: "China", name: "Superintendent in China", label: null, storm: null, ships: [4280, 1883], cols: 3, step: 90, size: 80, rect: CHINA_PANEL },
];

// Tracks. Every track is an array of [x, y] indexed by the engine value (clamp the value into the array first).
const row = (x0, y, dx, n) => Array.from({ length: n }, (_, i) => [Math.round(x0 + i * dx), y]);
const col = (x, y0, dy, n) => Array.from({ length: n }, (_, i) => [x, Math.round(y0 + i * dy)]);

// state.players[i].vp: top row 0..20 (index = vp; above 20 the +20 side shows at vp - 20); the printed -1,-2,-3 diamonds are vpNegative[-vp - 1].
export const VP = row(112, 111, 101.4, 21);
export const VP_NEGATIVE = [[113, 213], [113, 315], [113, 416]];
// state.balance (Company Balance, spaces 0..40 along the bottom edge; clamp to 0..40).
export const BALANCE = row(111, 2370, 113.1, 41);
// state.standing: 0 = F (failure), 1..7 = expectations 4,6,8,10,12,14,16 (data.rs EXPECT); index 4 prints "S".
export const STANDING = row(1242, 280, 127.5, 8);
// state.debt: 0..8 (data.rs DEBT_MAX = 8).
export const DEBT = row(1242, 560, 112, 9);
// state.turn (1-based, 1..8): index turn - 1. Red circles down the left side.
export const TURN = col(684, 534, 100, 8);
// state.vote.support: Pass 10..1, 0, 1..10 Fail down the right edge. Support >= 0 passes. Index = 10 - support (clamp support to -10..10).
export const VOTE = col(4800, 217, 102.5, 21);
export const VOTE_ENDS = { pass: [4800, 112], fail: [4800, 2375] };
// state.power_pos[token] = tree position 0 top (2), 1 middle (1), 2 bottom left (0), 3 bottom right (0) (data.rs POWER_AT);
// tokens TOK_SOCIAL 0, TOK_SHARES 1, TOK_SHIPPING 2, TOK_MANUF 3. Printed start labels: Social top, Company Share middle,
// Shipping bottom left, Manufacturing bottom right.
export const POWER = [[963, 284], [963, 425], [882, 565], [1044, 565]];
// state.exchange[0..4] prices 2,3,3,4,5 (data.rs EXCHANGE), leftmost first: ovals low, high, low, high, low.
export const EXCHANGE = [[875, 1570], [963, 1428], [1047, 1570], [1133, 1428], [1217, 1570]];
// state.prizes[0..4] (data.rs PRIZES: cost 2,4,8,14,20): the five country-house boxes down the left edge [x, y, w, h].
export const PRIZES = [[70, 494, 500, 332], [70, 860, 500, 334], [70, 1220, 500, 334], [70, 1586, 500, 334], [70, 1950, 500, 330]];

// state.display (3 London cards, CardLoc::Display): index i -> slot rect. Parent frame: LONDON_DISPLAY.
export const LONDON_DISPLAY = [797, 700, 1400, 562];
export const DISPLAY_SLOTS = [0, 1, 2].map((i) => [817 + i * 467, 740, 440, 500]);
// state.court (Court of Directors pieces), state.pensioners, vacant offices (offices[i].holder == null, in_play).
export const COURT = [800, 1735, 497, 190]; // members below the "Court of Directors" title
export const PENSIONERS = [1367, 1328, 246, 567];
export const VACANT_OFFICES = [1630, 1390, 553, 500]; // card area below the "Vacant Offices" title

// state.armies[0..2] (Bombay, Madras, Bengal = data.rs PRES_NAMES) boxes; the band splits active (above) and exhausted (below); commander = the band's oval.
// state.ally_active[0..6] = Nizam, Arcot, Jagat Seths, Awadh, Orissa, Rajput Prince, Sikhs (board.json local_alliances);
// allies print in the small hexagon at allyBox. Armies on the map use REGIONS[..].army.
export const ARMIES = [
	{ name: "Bombay", box: [2260, 65, 530, 565], band: [2260, 305, 530, 90], commander: [2331, 346], active: [2290, 110, 470, 185], exhausted: [2290, 405, 470, 190], allyBox: [2700, 580] },
	{ name: "Madras", box: [2260, 695, 530, 565], band: [2260, 935, 530, 90], commander: [2331, 976], active: [2290, 740, 470, 185], exhausted: [2290, 1035, 470, 190], allyBox: [2730, 1180] },
	{ name: "Bengal", box: [2260, 1325, 530, 565], band: [2260, 1565, 530, 90], commander: [2331, 1606], active: [2290, 1370, 470, 185], exhausted: [2290, 1665, 470, 190], allyBox: [2710, 1810] },
];

// Phase ribbon (state.phase, camelCase of Phase: turnStart, vote, londonAttrition, retire, prestige, family, newShares,
// firms, firmStrategy, hiring, operation, bonuses, revenue, events, parliament, upkeep, finalScoring, over).
// The ribbon runs up the left, along the bottom (one bubble per office) and up the right.
export const RIBBON = {
	london: [684, 1400], family: [684, 1610], firms: [684, 1840], hiring: [684, 2060],
	chairman: [866, 2230], trade: [1439, 2230], shipping: [1883, 2230], military: [2328, 2230],
	bombay: [2777, 2235], madras: [3405, 2235], bengal: [4005, 2235],
	china: [4640, 2062], bonuses: [4640, 1872], revenue: [4640, 1650], events: [4640, 1430], parliament: [4640, 1205], upkeep: [4640, 968],
};
// "vote" happens inside Parliament; "operation" follows the acting office (see OFFICES order for chairman..bengal).
export const PHASE_RIBBON = {
	turnStart: "turn", vote: "parliament", londonAttrition: "london", retire: "london", prestige: "london", family: "family",
	newShares: "family", firms: "firms", firmStrategy: "firms", hiring: "hiring", operation: "chairman", bonuses: "bonuses",
	revenue: "revenue", events: "events", parliament: "parliament", upkeep: "upkeep",
};
