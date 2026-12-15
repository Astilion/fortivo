// Pins the suite to the app's real timezone: on a UTC runner (CI) local-time
// and DST cases would pass even against a UTC-based implementation.
export default function globalSetup() {
  process.env.TZ = 'Europe/Warsaw';
}
