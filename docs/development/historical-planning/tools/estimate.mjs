// Pure arithmetic. No network, package processing, dependencies, or file writes.
// All workload inputs below are illustrative assumptions, NOT inventory estimates.
const GiB = 2 ** 30;
const packages = 1000;
const cases = [
  { name: 'optimistic', packageGiB: 0.5, expansion: 2, networkMbps: 100,
    reconstructionFraction: 0.1, cacheHit: 0.8, baseCpuSecondsPerGiB: 60,
    reconstructionCpuSecondsPerGiB: 300, effectiveCores: 5, failureFraction: 0.01,
    observationsPerPackage: 1000, uniqueRatio: 0.2, compressedObservationBytes: 200,
    compressedArtifactBytes: 150, activePackages: 1, dependencyCacheGiB: 8,
    diskGiBPerHour: 300, dutyFraction: 0.75 },
  { name: 'expected', packageGiB: 1, expansion: 4, networkMbps: 50,
    reconstructionFraction: 0.4, cacheHit: 0.5, baseCpuSecondsPerGiB: 180,
    reconstructionCpuSecondsPerGiB: 900, effectiveCores: 4, failureFraction: 0.05,
    observationsPerPackage: 5000, uniqueRatio: 0.4, compressedObservationBytes: 350,
    compressedArtifactBytes: 250, activePackages: 2, dependencyCacheGiB: 16,
    diskGiBPerHour: 200, dutyFraction: 0.5 },
  { name: 'pessimistic', packageGiB: 2, expansion: 8, networkMbps: 10,
    reconstructionFraction: 0.8, cacheHit: 0.2, baseCpuSecondsPerGiB: 600,
    reconstructionCpuSecondsPerGiB: 2400, effectiveCores: 2, failureFraction: 0.15,
    observationsPerPackage: 15000, uniqueRatio: 0.7, compressedObservationBytes: 600,
    compressedArtifactBytes: 400, activePackages: 2, dependencyCacheGiB: 32,
    diskGiBPerHour: 100, dutyFraction: 0.25 },
];
function estimate(s) {
  const retry = 1 / (1 - s.failureFraction);
  const inputGiB = packages * s.packageGiB;
  // Proxy: each reconstruction cache miss costs one additional same-sized prerequisite.
  // Actual dependency DAG must replace this assumption, including media/checkpoint fan-in.
  const dependencyGiB = inputGiB * s.reconstructionFraction * (1 - s.cacheHit);
  const transferGiB = (inputGiB + dependencyGiB) * retry;
  const expandedGiB = inputGiB * s.expansion;
  const cpuHours = (inputGiB * s.baseCpuSecondsPerGiB +
    expandedGiB * s.reconstructionFraction * (1 - s.cacheHit) *
    s.reconstructionCpuSecondsPerGiB) * retry / 3600;
  const networkHours = transferGiB * GiB * 8 / (s.networkMbps * 1e6) / 3600;
  const cpuWallHours = cpuHours / s.effectiveCores;
  const diskHours = (transferGiB + expandedGiB * retry * 2) / s.diskGiBPerHour;
  const observations = packages * s.observationsPerPackage;
  const uniqueArtifacts = observations * s.uniqueRatio;
  const metadataGiB = (observations * s.compressedObservationBytes +
    uniqueArtifacts * s.compressedArtifactBytes) / GiB;
  const peakWorkingGiB = s.activePackages * s.packageGiB * (1 + 2 * s.expansion);
  const lowerWallHours = Math.max(networkHours, cpuWallHours, diskHours);
  const upperWallHours = networkHours + cpuWallHours + diskHours;
  return { scenario: s.name, assumptions: s, estimates: { inputGiB, dependencyGiB,
    transferGiB, expandedGiB, cpuHours, networkHours, cpuWallHours, diskHours,
    overlapLowerWallHours: lowerWallHours, sequentialComparisonWallHours: upperWallHours,
    calendarDayComparisons: { idealOverlap: lowerWallHours / 24 / s.dutyFraction,
      sequential: upperWallHours / 24 / s.dutyFraction },
    peakWorkingGiB, dependencyCacheGiB: s.dependencyCacheGiB, observations,
    uniqueArtifacts, compressedMetadataGiB: metadataGiB,
    shardsAt8MiB: Math.ceil(metadataGiB * 128),
    metadataBudgetIncludesProvenance: false } };
}
const expected = cases[1];
const sensitivities = [
  ['networkMbps', [10, 50, 100]], ['packageGiB', [0.5, 1, 2]],
  ['reconstructionFraction', [0, 0.4, 0.8]], ['cacheHit', [0, 0.5, 0.9]],
  ['effectiveCores', [1, 2, 4, 8]], ['failureFraction', [0, 0.05, 0.2]],
  ['activePackages', [1, 2, 4]],
].map(([parameter, values]) => ({ parameter, cases: values.map(value => {
  const r = estimate({ ...expected, [parameter]: value });
  return { value, lowerWallHours: r.estimates.overlapLowerWallHours,
    transferGiB: r.estimates.transferGiB, peakWorkingGiB: r.estimates.peakWorkingGiB };
}) }));
console.log(JSON.stringify({ modelVersion: 1, packageCount: packages,
  status: 'Illustrative per-1000-package scenarios; not predictions of Windows history',
  scenarios: cases.map(estimate), sensitivities }, null, 2));
