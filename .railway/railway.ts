import { defineRailway, github, project, service, volume } from "railway/iac";
// This repository manages only its own resources in the environment. Other
// repositories export their own partial name.
// See https://docs.railway.com/infrastructure-as-code#multi-repo-projects
export const partial = "stremio-letterboxd-addons";
export default defineRailway(() => {
  // SQLite database. Declared here so no plan ever detaches it.
  const database = volume("stremio-letterboxd-addons-volume", { region: "us-west2", sizeMB: 20000 });

  const stremioLetterboxdAddons = service("stremio-letterboxd-addons", {
    source: github("esp4ce/stremio-letterboxd-addon", { branch: "main", checkSuites: true, rootDirectory: "/backend" }),
    build: { buildCommand: "npm install && npm run build", buildEnvironment: "V3", builder: "RAILPACK", watchPatterns: ["/backend/**"] },
    // Run node directly so SIGTERM reaches the app; through npm it ends as a non-zero exit.
    start: "node dist/index.js",
    healthcheck: "/health",
    // Seconds a new deployment has to answer: the previous one is already stopped (one volume, one
    // instance), so a start-up that runs a long migration needs the room.
    healthcheckTimeout: 300,
    replicas: { "us-west2": 1 },
    deploy: {
      // Time between SIGTERM and SIGKILL, so in-flight requests and the native sync job can finish.
      drainingSeconds: 15,
      // A web service should never stay down: restart whatever the exit cause.
      restartPolicyType: "ALWAYS",
      // Never sleep: background workers (native sync, watched library) must keep running.
      sleepApplication: false,
    },
    domains: [{ domain: "api.stremboxd.com", port: 3001 }],
    volumeMounts: { "/app/data": database },
  });

  return project("stremboxd", {
    variables: { managed: false },
    resources: [database, stremioLetterboxdAddons],
  });
});
