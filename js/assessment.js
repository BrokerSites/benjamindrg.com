/* BDRG assessment. Vanilla JS; no modifications to existing Lambda or shared contact script.
 * The existing Lambda expects { fields, recaptchaResponse, destinationEmail }.
 * Keep a flat fields object: Lambda iterates Object.entries(fields) into SES plaintext.
 */
(() => {
  'use strict';
  const form = document.getElementById('bdrg-assessment-form');
  if (!form) return;
  const id = key => document.getElementById('bdrg-' + key);
  const field = name => form.elements.namedItem(name);
  const get = name => String(field(name)?.value ?? '').trim();
  const amount = name => Math.max(0, Number(get(name)) || 0);
  const cash = value => new Intl.NumberFormat('en-US', {style:'currency', currency:'USD', maximumFractionDigits:2}).format(value);
  const percent = value => value.toFixed(1) + '%';
  const tokenElement = id('recaptcha-response');
  const submitButton = form.querySelector('.bdrg-submit');
  const status = id('submit-status');
  let sending = false;
  let calculated = null;
  let captchaToken = '';

  const updateButton = () => {
    submitButton.disabled = sending || !captchaToken;
  };
  window.bdrgCaptchaReady = function(token) {
    captchaToken = token || '';
    tokenElement.value = captchaToken;
    updateButton();
  };
  window.bdrgCaptchaExpired = function() {
    captchaToken = '';
    tokenElement.value = '';
    updateButton();
  };
  const showStatus = (message, state = '') => {
    status.textContent = message;
    status.dataset.state = state;
  };
  const setText = (key, text) => { id(key).textContent = text; };
  const modeNow = () => get('assessment_type');
  function updateMode() {
    const mortgage = modeNow() === 'mortgage';
    const rentalInputs = id('rental-costs');
    const mortgageInputs = id('mortgage-costs');
    rentalInputs.hidden = mortgage;
    rentalInputs.disabled = mortgage;
    mortgageInputs.hidden = !mortgage;
    mortgageInputs.disabled = !mortgage;
    id('out-multiple-row').hidden = mortgage;
    calculate();
  }
  function calculate() {
    const mode = modeNow();
    const gross = amount('gross');
    const net = amount('net');
    const housing = mode === 'rental' ? amount('rent') : amount('pi') + amount('tax') + amount('insurance') + amount('hoa');
    const debt = amount('debt');
    const total = housing + debt + amount('utilities') + amount('living') + amount('other');
    const remaining = net - total;
    const front = gross > 0 ? housing / gross * 100 : 0;
    const back = gross > 0 ? (housing + debt) / gross * 100 : 0;
    const expensesRatio = net > 0 ? total / net * 100 : 0;
    const rentMultiple = housing > 0 ? gross / housing : 0;
    const complete = gross > 0 && net > 0 && housing > 0 && (mode !== 'mortgage' || amount('pi') > 0);
    const risk = !complete ? 'Incomplete' : remaining < 0 || front > 40 || back > 50 || expensesRatio > 100 ? 'High' : front > 30 || back > 43 || expensesRatio > 85 ? 'Moderate' : 'Lower';
    calculated = {mode,gross,net,housing,debt,total,remaining,front,back,expensesRatio,rentMultiple,risk,complete};
    setText('out-housing', complete ? cash(housing) : '—');
    setText('out-expenses', complete ? cash(total) : '—');
    setText('out-cash', complete ? cash(remaining) : '—');
    setText('out-annual', complete ? cash(remaining * 12) : '—');
    setText('out-front', complete ? percent(front) : '—');
    setText('out-back', complete ? percent(back) : '—');
    setText('out-expense-ratio', complete ? percent(expensesRatio) : '—');
    setText('out-multiple', complete && mode === 'rental' ? rentMultiple.toFixed(2) + '×' : '—');
    const badge = id('out-risk');
    badge.textContent = risk === 'Incomplete' ? risk : risk + ' budget pressure';
    badge.dataset.risk = risk.toLowerCase();
    setText('out-observations', !complete ? 'Enter monthly income and housing costs to see an estimate.' : remaining < 0 ? `Estimated monthly shortfall: ${cash(Math.abs(remaining))}. Review all costs with the broker.` : `Estimated remaining monthly cash: ${cash(remaining)}. This estimate is not a qualification or approval.`);
  }

  function collectFields() {
    const r = calculated;
    const fields = {
      'Submission Type': 'BDRG Rental & Mortgage Financial Assessment',
      'Assessment Type': r.mode === 'rental' ? 'Rental' : 'Mortgage',
      name: get('name'),
      email: get('email'),
      phone: get('phone'),
      'Property Address': get('property') || 'Not provided',
      'Employment / Income Source': get('employment'),
      'Self-Reported Credit Score': get('credit') || 'Not provided',
      'Gross Monthly Income': cash(r.gross),
      'Net Monthly Take-Home Income': cash(r.net)
    };
    if (r.mode === 'rental') {
      fields['Monthly Rent'] = cash(amount('rent'));
    } else {
      fields['Monthly Principal & Interest'] = cash(amount('pi'));
      fields['Monthly Property Taxes'] = cash(amount('tax'));
      fields['Monthly Homeowners Insurance'] = cash(amount('insurance'));
      fields['Monthly HOA / Condo Fees'] = cash(amount('hoa'));
    }
    Object.assign(fields, {
      'Total Monthly Housing': cash(r.housing),
      'Monthly Utilities': cash(amount('utilities')),
      'Monthly Debt Payments': cash(r.debt),
      'Monthly Food Transportation & Living': cash(amount('living')),
      'Other Monthly Expenses': cash(amount('other')),
      'Total Listed Monthly Expenses': cash(r.total),
      'Estimated Remaining Monthly Cash': cash(r.remaining),
      'Estimated Remaining Annual Cash': cash(r.remaining * 12),
      'Housing to Gross Income Ratio': percent(r.front),
      'Housing Plus Debt to Gross Income Ratio': percent(r.back),
      'Expenses to Net Income Ratio': percent(r.expensesRatio)
    });
    if (r.mode === 'rental') fields['Gross Income to Rent Multiple'] = r.rentMultiple.toFixed(2) + 'x';
    fields['Preliminary Budget Pressure Indicator'] = r.risk;
    fields['Additional Notes'] = get('notes') || 'None';
    fields['Information Sharing Consent'] = 'Checked by submitter';
    fields['Assessment Disclaimer'] = 'Preliminary self-reported budget estimate. Not a tenant approval, credit decision or mortgage prequalification.';
    return fields;
  }

  form.addEventListener('input', calculate);
  form.addEventListener('change', event => {
    if (event.target.name === 'assessment_type') updateMode();
    else calculate();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (sending) return;
    calculate();
    if (!form.reportValidity()) return;
    if (!calculated.complete) {
      showStatus('Please enter a valid income and housing payment before submitting.', 'error');
      return;
    }
    const responseToken = captchaToken || (typeof grecaptcha !== 'undefined' ? grecaptcha.getResponse() : '');
    if (!responseToken) {
      showStatus('Please complete the reCAPTCHA challenge.', 'error');
      return;
    }
    const payload = {
      fields: collectFields(),
      recaptchaResponse: responseToken,
      destinationEmail: get('destination')
    };
    sending = true;
    updateButton();
    showStatus('Sending your assessment…');
    try {
      const response = await fetch('https://br349ncgyg.execute-api.us-east-2.amazonaws.com/prod/form', {
        method: 'POST',
        headers: {'Content-Type':'application/json'},
        body: JSON.stringify(payload)
      });
      if (!response.ok) throw new Error('The server did not accept your submission.');
      showStatus('Your assessment was submitted successfully to Benjamin Douglas Realty Group.', 'success');
      // Keep submitted fields visible so the user can reference them.
    } catch (error) {
      showStatus('Unable to send your assessment. Please try again or contact the brokerage directly.', 'error');
    } finally {
      sending = false;
      if (typeof grecaptcha !== 'undefined') {
        try { grecaptcha.reset(); } catch (_) { /* widget not initialized */ }
      }
      window.bdrgCaptchaExpired();
    }
  });
  id('print').addEventListener('click', () => window.print());
  updateMode();
  updateButton();
})();
