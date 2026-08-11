import React, { useState } from 'react';
import { CountrySelect } from '../components/CountrySelect';

export function SignupPage() {
  const [country, setCountry] = useState('');

  return (
    <div>
      <h1>Create your account</h1>
      <CountrySelect value={country} onChange={setCountry} />
      <button type="submit">Sign up</button>
      <p>{'Something went wrong. Please try again later.'}</p>
    </div>
  );
}
