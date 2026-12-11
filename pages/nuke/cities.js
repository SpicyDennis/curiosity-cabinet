// Ground Zero: targets and weapons.
// Population model: each metro area is an exponential density cone D(r) = D0·e^(−r/b), where D0 is the
// core density (people/km²) and b is chosen so the cone holds the metro population: P = 2π·D0·b².
// It is an approximation, not census data. Water (read from the map tiles) is masked out and the
// people it would have held are spread over the nearby land.
window.GZData = (() => {
  // [id, name, country, lat, lon, metro population (millions), core density /km²]
  const C = [
    ["newyork", "New York", "USA", 40.7549, -73.9840, 19.5, 26000],
    ["washington", "Washington, D.C.", "USA", 38.8977, -77.0365, 6.3, 6000],
    ["losangeles", "Los Angeles", "USA", 34.0522, -118.2437, 13.0, 8000],
    ["chicago", "Chicago", "USA", 41.8781, -87.6298, 9.4, 11000],
    ["sanfrancisco", "San Francisco", "USA", 37.7793, -122.4193, 4.7, 9000],
    ["houston", "Houston", "USA", 29.7604, -95.3698, 7.1, 4000],
    ["seattle", "Seattle", "USA", 47.6062, -122.3321, 4.0, 5000],
    ["toronto", "Toronto", "Canada", 43.6532, -79.3832, 6.2, 8000],
    ["mexicocity", "Mexico City", "Mexico", 19.4326, -99.1332, 21.8, 16000],
    ["saopaulo", "São Paulo", "Brazil", -23.5505, -46.6333, 22.0, 13000],
    ["rio", "Rio de Janeiro", "Brazil", -22.9068, -43.1729, 13.5, 12000],
    ["london", "London", "UK", 51.5074, -0.1278, 9.6, 11000],
    ["paris", "Paris", "France", 48.8566, 2.3522, 11.1, 21000],
    ["berlin", "Berlin", "Germany", 52.5200, 13.4050, 4.6, 8000],
    ["rome", "Rome", "Italy", 41.9028, 12.4964, 4.3, 8000],
    ["madrid", "Madrid", "Spain", 40.4168, -3.7038, 6.7, 14000],
    ["moscow", "Moscow", "Russia", 55.7539, 37.6208, 13.0, 12000],
    ["kyiv", "Kyiv", "Ukraine", 50.4501, 30.5234, 3.5, 8000],
    ["istanbul", "Istanbul", "Türkiye", 41.0082, 28.9784, 15.6, 16000],
    ["cairo", "Cairo", "Egypt", 30.0444, 31.2357, 21.3, 28000],
    ["lagos", "Lagos", "Nigeria", 6.4550, 3.3841, 15.4, 15000],
    ["johannesburg", "Johannesburg", "South Africa", -26.2041, 28.0473, 10.0, 5000],
    ["tehran", "Tehran", "Iran", 35.6892, 51.3890, 9.4, 13000],
    ["telaviv", "Tel Aviv", "Israel", 32.0853, 34.7818, 4.2, 9000],
    ["karachi", "Karachi", "Pakistan", 24.8607, 67.0011, 16.8, 22000],
    ["delhi", "New Delhi", "India", 28.6139, 77.2090, 32.0, 22000],
    ["mumbai", "Mumbai", "India", 19.0760, 72.8777, 21.3, 30000],
    ["beijing", "Beijing", "China", 39.9042, 116.4074, 21.5, 15000],
    ["shanghai", "Shanghai", "China", 31.2304, 121.4737, 24.9, 18000],
    ["hongkong", "Hong Kong", "China", 22.2800, 114.1588, 7.5, 25000],
    ["taipei", "Taipei", "Taiwan", 25.0330, 121.5654, 7.0, 16000],
    ["seoul", "Seoul", "South Korea", 37.5665, 126.9780, 25.5, 17000],
    ["pyongyang", "Pyongyang", "North Korea", 39.0392, 125.7625, 3.1, 8000],
    ["tokyo", "Tokyo", "Japan", 35.6812, 139.7671, 37.2, 14000],
    ["hiroshima", "Hiroshima (1945 hypocentre)", "Japan", 34.3955, 132.4536, 1.4, 9000],
    ["nagasaki", "Nagasaki (1945 hypocentre)", "Japan", 32.7737, 129.8634, 0.8, 7000],
    ["singapore", "Singapore", "Singapore", 1.2840, 103.8510, 5.9, 11000],
    ["jakarta", "Jakarta", "Indonesia", -6.1754, 106.8272, 33.0, 15000],
    ["manila", "Manila", "Philippines", 14.5995, 120.9842, 24.0, 25000],
    ["bangkok", "Bangkok", "Thailand", 13.7563, 100.5018, 17.0, 12000],
    ["sydney", "Sydney", "Australia", -33.8688, 151.2093, 5.3, 6000],
  ];
  const cities = C.map(([id, name, country, lat, lon, popM, d0]) => {
    const P = popM * 1e6;
    return { id, name, country, lat, lon, pop: P, d0, b: Math.sqrt(P / (2 * Math.PI * d0)) }; // b in km
  });

  // People per km² at a point: the sum of every nearby metro cone plus a thin rural floor.
  function density(lat, lon) {
    let d = 25;
    const kx = 111.32 * Math.cos(lat * Math.PI / 180);
    for (const c of cities) {
      const dx = (lon - c.lon) * kx, dy = (lat - c.lat) * 110.57;
      if (Math.abs(dx) > 400 || Math.abs(dy) > 400) continue;
      d += c.d0 * Math.exp(-Math.hypot(dx, dy) / c.b);
    }
    return d;
  }

  // [name, yield kt, fission fraction, kind, note]
  const W = [
    ["Davy Crockett (W54)", 0.02, 1, "fission", "Smallest US warhead, fired from a recoilless rifle."],
    ["Little Boy (Hiroshima)", 15, 1, "fission", "Gun-type uranium bomb, 6 August 1945."],
    ["Fat Man (Nagasaki)", 21, 1, "fission", "Implosion plutonium bomb, 9 August 1945."],
    ["B61-12 (max)", 50, 0.5, "thermonuclear", "Current US gravity bomb, selectable 0.3–50 kt."],
    ["W76-1 (Trident II)", 90, 0.5, "thermonuclear", "The most numerous US submarine warhead."],
    ["North Korea, 2017 test", 250, 0.5, "thermonuclear", "Estimated yield of its sixth test."],
    ["W87 (Minuteman III)", 300, 0.5, "thermonuclear", "US ICBM warhead."],
    ["W88 (Trident II)", 455, 0.5, "thermonuclear", "High-yield US submarine warhead."],
    ["Ivy King", 500, 1, "fission", "Largest pure-fission bomb ever tested (1952)."],
    ["B83", 1200, 0.5, "thermonuclear", "Largest weapon in the US stockpile."],
    ["Ivy Mike", 10400, 0.77, "thermonuclear", "First true hydrogen bomb (1952), 77% of it fission."],
    ["Castle Bravo", 15000, 0.67, "thermonuclear", "Largest US test (1954); its fallout reached Rongelap."],
    ["R-36M (SS-18) single warhead", 20000, 0.5, "thermonuclear", "Soviet heavy ICBM, Mod 3."],
    ["Tsar Bomba", 50000, 0.03, "thermonuclear", "Largest bomb ever exploded (1961); 97% fusion, so very clean."],
  ];
  const weapons = W.map(([name, kt, ff, kind, note]) => ({ name, kt, ff, kind, note }));

  return { cities, density, weapons };
})();
