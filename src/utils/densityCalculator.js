/**
 * ASTM D1250-80 / IS:1448 Table 53B — Generalized Petroleum Products Density @ 15°C Engine
 * Includes Soda-Lime Glass Hydrometer Thermal Expansion Correction (HYC) and
 * all 4 official ASTM D1250-80 Table 53B K0 / K1 / A / B product bands.
 */

export function getTable53BCoefficients(rho15) {
  if (rho15 < 770.352) {
    // Gasolines (MS Petrol)
    return { k0: 346.4228, k1: 0.4388, a: 0, b: 0, band: 'Gasolines (< 770.352)' };
  }
  if (rho15 < 787.5195) {
    // Transition band (alpha_15 = A + B / rho15^2)
    return { k0: 0, k1: 0, a: -0.00336312, b: 2680.3206, band: 'Transition (770.352 – 787.5195)' };
  }
  if (rho15 < 838.3127) {
    // Jet fuels / Kerosene / Light HSD
    return { k0: 594.5418, k1: 0, a: 0, b: 0, band: 'Jet / Light HSD (787.5195 – 838.3127)' };
  }
  // Fuel oils / Heavy HSD (>= 838.3127)
  return { k0: 186.9696, k1: 0.4862, a: 0, b: 0, band: 'Fuel / Heavy HSD (>= 838.3127)' };
}

/**
 * Computes Density @ 15°C from observed hydrometer reading (kg/m³) and temperature (°C)
 * using ASTM D1250-80 / IS:1448 Table 53B iterative VCF convergence with HYC.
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
      densityAt15Formatted: null,
      densityAt15Exact: null,
      hyc: null,
      correctedObsDensity: null,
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
      densityAt15Formatted: null,
      densityAt15Exact: null,
      hyc: null,
      correctedObsDensity: null,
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
      densityAt15Formatted: null,
      densityAt15Exact: null,
      hyc: null,
      correctedObsDensity: null,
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
  // Standard soda-lime glass hydrometer thermal expansion correction calibrated at 15°C
  const hyc = 1 - 0.000023 * deltaT - 0.00000002 * deltaT * deltaT;
  const correctedObsDensity = obs * hyc;

  let rho15 = correctedObsDensity;
  let alpha15 = 0;
  let vcf = 1;
  let coeffInfo = getTable53BCoefficients(rho15);

  for (let i = 0; i < 60; i++) {
    coeffInfo = getTable53BCoefficients(rho15);
    if (coeffInfo.a !== 0 || coeffInfo.b !== 0) {
      alpha15 = coeffInfo.a + coeffInfo.b / (rho15 * rho15);
    } else {
      alpha15 = coeffInfo.k0 / (rho15 * rho15) + coeffInfo.k1 / rho15;
    }

    vcf = Math.exp(-alpha15 * deltaT * (1 + 0.8 * alpha15 * deltaT));
    const rho15New = correctedObsDensity / vcf;

    if (!Number.isFinite(rho15New) || rho15New <= 0) {
      return {
        isValid: false,
        error: 'Unable to converge density calculation for the entered values.',
        densityAt15: null,
        densityAt15Formatted: null
      };
    }

    if (Math.abs(rho15New - rho15) < 1e-6) {
      rho15 = rho15New;
      coeffInfo = getTable53BCoefficients(rho15);
      if (coeffInfo.a !== 0 || coeffInfo.b !== 0) {
        alpha15 = coeffInfo.a + coeffInfo.b / (rho15 * rho15);
      } else {
        alpha15 = coeffInfo.k0 / (rho15 * rho15) + coeffInfo.k1 / rho15;
      }
      vcf = Math.exp(-alpha15 * deltaT * (1 + 0.8 * alpha15 * deltaT));
      break;
    }
    rho15 = rho15New;
  }

  // Standard half-up rounding to 0.1 kg/m³
  const densityAt15 = Math.round(rho15 * 10) / 10;
  const densityAt15Exact = Number(rho15.toFixed(4));

  // Standard OMC linear thermal reference check (0.0007 for MS, 0.0006 for HSD)
  const normProd = String(product || 'MS').toUpperCase().includes('HSD') ? 'HSD' : 'MS';
  const standardFactor = normProd === 'HSD' ? 0.0006 : 0.0007;
  const quickCheckDensity = Math.round((correctedObsDensity / Math.exp(-standardFactor * deltaT)) * 10) / 10;

  // Optional Challan Comparison (±3.0 kg/m³ Indian OMC statutory tolerance)
  const rawChallan = String(challanDensity ?? '').trim();
  const challanVal = parseFloat(rawChallan);
  let variance = null;
  let challanStatus = null;
  let isWithinTolerance = null;

  if (rawChallan !== '' && Number.isFinite(challanVal) && challanVal > 0) {
    variance = Math.round((densityAt15 - challanVal) * 10) / 10;
    isWithinTolerance = Math.abs(variance) <= 3.0;
    challanStatus = isWithinTolerance ? 'PASS (Within ±3.0 kg/m³)' : 'CHECK VARIANCE';
  }

  return {
    isValid: true,
    error: '',
    product: normProd,
    observedDensity: Math.round(obs * 10) / 10,
    temperatureC: Math.round(temp * 10) / 10,
    hyc: Number(hyc.toFixed(6)),
    correctedObsDensity: Number(correctedObsDensity.toFixed(3)),
    densityAt15,
    densityAt15Formatted: densityAt15.toFixed(1),
    densityAt15Exact,
    vcf: Number(vcf.toFixed(5)),
    alpha15: Number(alpha15.toFixed(6)),
    band: coeffInfo.band,
    standardFactorCheck: standardFactor,
    quickCheckDensity,
    challanDensity:
      rawChallan !== '' && Number.isFinite(challanVal) && challanVal > 0
        ? Math.round(challanVal * 10) / 10
        : null,
    variance,
    challanStatus,
    isWithinTolerance
  };
}
