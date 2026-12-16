# Flightyear

[**Make your flight video**](https://jkuncheria.github.io/flightyear/) · [Built by Justin](https://x.com/SonGokuAI)

Turn a list of cities, airport names or airport codes into a vertical video of your year in flights. Search, animation and export run in your browser. No account, API key or upload required.

[![A plane flies over the Mediterranean on its way to Athens in Flightyear](assets/preview.jpg)](https://jkuncheria.github.io/flightyear/)

## Make a video

1. Open [Flightyear](https://jkuncheria.github.io/flightyear/), select **Paste list** and try `London, Lisbon, Athens, Cairo, Dubai`. Arrows and line breaks work too. Or search for each stop individually. For example, `O’Hare`, `Chicago O'Hare International Airport` and `ORD` all add Chicago.
2. Check the matches. Include your starting point, trips back home and any layovers you want to count. For ambiguous names, try `London ON` or an uppercase airport code. Drag stops to reorder them or focus a handle and use the arrow keys.
3. Pick a year or hide it. Preview the animation, select **Download video**, keep the tab visible while it renders, then save the file. Add music when you post.

You can enter up to 75 stops. Flying home twice draws both return legs. The last frame counts each distinct stop and country code once. Consecutive repeats collapse into a single stop.

The opening zoom lasts two seconds. The camera follows the plane between stops, then pulls back for the final count and flags. Each leg lasts a whole number of beats at 120 BPM. For a matching soundtrack, line up the first beat of a 120 BPM track with the start of the video. Exports are silent.

The map illustrates your itinerary. It draws arcs between approximate locations and groups many airports by metro area. Actual flight paths and airport coordinates can differ. Smaller places may be missing from search.

## Run locally

Clone this repository and serve the folder over HTTP.

```sh
git clone https://github.com/jkuncheria/flightyear.git
cd flightyear
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [localhost:8000](http://localhost:8000). Everything needed to run the app ships here. Opening the HTML file directly can block local data loading. Use HTTPS when deploying to a web host so that supported browsers can use WebCodecs.

- [app.js](app.js) manages route entry, previews and downloads. The app holds your route in memory. Reloading clears it. The web host receives normal page and asset requests. The app sends no route, search terms or video to a server.
- [cities.js](cities.js) indexes over 36,000 places and 4,000 airport and metro codes locally. To refresh the bundled data, run `python3 tools/build-cities.py` with Python 3.10+, curl and an internet connection.
- [globe.js](globe.js) renders the Earth and route using WebGL and Canvas, with a software fallback.
- [encoder.js](encoder.js) builds a silent 720 × 1280 H.264 MP4 with WebCodecs when available. Other browsers may use real-time MediaRecorder and produce MP4 or WebM. If a browser cannot export, try a recent desktop Chrome. Long routes can take more time and memory.

Run the offline route and search tests with `node --test tools/test.cjs` on Node 20 or newer. To check video export, try the example list above. The closing frame should read **5 stops · 5 countries**.

## License and credits

The application code is available under the [MIT License](LICENSE). Bundled assets retain their own terms.

- Earth imagery by Reto Stöckli, [NASA Earth Observatory, Blue Marble Next Generation](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography-bathymetry/). The May map is resized for the browser.
- Place names, coordinates and country data from [GeoNames](https://www.geonames.org/export/), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The bundled index selects and renames places, rounds coordinates, adds aliases and destinations, and combines them with airport codes.
- Airport names and codes from [OurAirports](https://ourairports.com/data/), public domain, mapped to nearby destinations.
- [Manrope](https://github.com/google/fonts/tree/main/ofl/manrope) under the [SIL Open Font License](assets/OFL.txt).
