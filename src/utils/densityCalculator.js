/**
 * ASTM D1250 / IS:1448 Table 53B — Generalized Petroleum Products Density @ 15°C Engine
 * Iterative thermal expansion convergence (K0 / rho15^2 + K1 / rho15).
 */

export function getTable53BCoefficients(rho15) {
  if (rho15 < 770.35) {
    // Gasolines / Motor Spirit (MS)
    return { K0: 346.4228, K1: 0.4388, band: 'Gasolines (< 770.35)' };
  }
  if (rho15 < 838.31) {
    // Transition / Middle Distillates / Light Gas Oils
    return { K0: 594.5418, K1: 0, band: 'Transition / Gas Oil (770.35 – 838.31)' };
  }
  // Diesel / Heavy Gas Oils (HSD >= 838.31)
  return { K0: 186.9696, K1: 0.4862, band: 'Fuel / Gas Oils (>= 838.31)' };
}

/**
 * Computes Density @ 15°C from observed hydrometer reading (kg/m³) and temperature (°C)
 * using ASTM D1250 / IS:1448 Table 53B iterative VCF convergence.
 * Optionally compares against Invoice / Challan Density @ 15°C (±3.0 kg/m³ OMC tolerance).
 */
export function calculateDensityAt15C({
  observedDensity,
  temperatureC,
  product = 'MS',
  challanDensity = ''
}) {
  const rawObs = String(observedDensity ?? '').trim();
  const rawTemp = String(temperatureC ?? '').trim();
  const obs = parseFloat(rawObs);
  const temp = parseFloat(rawTemp);

  if (rawObs === '' || rawTemp === '' || !Number.isFinite(obs) || !Number.isFinite(temp)) {
    return {
      isValid: false,
      error: '',
      densityAt15: null,
      densityAt15Exact: null,
      vcf: null,
      alpha15: null,
      standardFactorCheck: null,
      quickCheckDensity: null,
      variance: null,
      challanStatus: null,
      isWithinTolerance: null
    };
  }

  if (obs <= 400 || obs >= 1200) {
    return {
      isValid: false,
      error: 'Observed hydrometer reading must be between 400 and 1200 kg/m³.',
      densityAt15: null,
      densityAt15Exact: null,
      vcf: null,
      alpha15: null,
      standardFactorCheck: null,
      quickCheckDensity: null,
      variance: null,
      challanStatus: null,
      isWithinTolerance: null
    };
  }

  if (temp < 0 || temp > 60) {
    return {
      isValid: false,
      error: 'Temperature must be between 0.0 °C and 60.0 °C.',
      densityAt15: null,
      densityAt15Exact: null,
      vcf: null,
      alpha15: null,
      standardFactorCheck: null,
      quickCheckDensity: null,
      variance: null,
      challanStatus: null,
      isWithinTolerance: null
    };
  }

  const deltaT = temp - 15.0;
  let rho15 = obs;
  let alpha15 = 0;
  let vcf = 1;
  let coeffInfo = getTable53BCoefficients(rho15);

  for (let i = 0; i < 40; i++) {
    coeffInfo = getTable53BCoefficients(rho15);
    alpha15 = (coeffInfo.K0 / (rho15 * rho15)) + (coeffInfo.K1 / rho15);
    vcf = Math.exp(-alpha15 * deltaT * (1 + 0.8 * alpha15 * deltaT));
    const rho15New = obs / vcf;

    if (!Number.isFinite(rho15New) || rho15New <= 0) {
      return {
        isValid: false,
        error: 'Unable to converge density calculation for the entered values.',
        densityAt15: null
      };
    }

    if (Math.abs(rho15New - rho15) < 0.0001) {
      rho15 = rho15New;
      coeffInfo = getTable53BCoefficients(rho15);
      alpha15 = (coeffInfo.K0 / (rho15 * rho15)) + (coeffInfo.K1 / rho15);
      vcf = Math.exp(-alpha15 * deltaT * (1 + 0.8 * alpha15 * deltaT));
      break;
    }
    rho15 = rho15New;
  }

  const densityAt15 = Number(rho15.toFixed(1));
  const densityAt15Exact = Number(rho15.toFixed(3));

  // Standard OMC linear thermal reference check (0.0007 for MS, 0.0006 for HSD)
  const normProd = String(product || 'MS').toUpperCase().includes('HSD') ? 'HSD' : 'MS';
  const standardFactor = normProd === 'HSD' ? 0.0006 : 0.0007;
  const quickCheckDensity = Number((obs / Math.exp(-standardFactor * deltaT)).toFixed(1));

  // Optional Challan Comparison (±3.0 kg/m³ Indian OMC statutory tolerance)
  const rawChallan = String(challanDensity ?? '').trim();
  const challanVal = parseFloat(rawChallan);
  let variance = null;
  let challanStatus = null;
  let isWithinTolerance = null;

  if (rawChallan !== '' && Number.isFinite(challanVal) && challanVal > 0) {
    variance = Number((densityAt15 - challanVal).toFixed(1));
    isWithinTolerance = Math.abs(variance) <= 3.0;
    challanStatus = isWithinTolerance ? 'PASS (Within ±3.0 kg/m³)' : 'CHECK VARIANCE';
  }

  return {
    isValid: true,
    error: '',
    product: normProd,
    observedDensity: Number(obs.toFixed(1)),
    temperatureC: Number(temp.toFixed(1)),
    densityAt15,
    densityAt15Exact,
    vcf: Number(vcf.toFixed(5)),
    alpha15: Number(alpha15.toFixed(6)),
    band: coeffInfo.band,
    standardFactorCheck: standardFactor,
    quickCheckDensity,
    challanDensity: rawChallan !== '' && Number.isFinite(challanVal) && challanVal > 0 ? Number(challanVal.toFixed(1)) : null,
    variance,
    challanStatus,
    isWithinTolerance
  };
}
