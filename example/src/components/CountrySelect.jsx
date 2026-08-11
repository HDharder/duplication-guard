import React from 'react';

const COUNTRIES = ['United States', 'Canada', 'Brazil', 'Portugal', 'Spain'];

export function CountrySelect({ value, onChange }) {
  return (
    <select
      className="border rounded px-2 py-1 text-sm"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="" disabled>
        Select a country
      </option>
      {COUNTRIES.map((country) => (
        <option key={country} value={country}>
          {country}
        </option>
      ))}
    </select>
  );
}
