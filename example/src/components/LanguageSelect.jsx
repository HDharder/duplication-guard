import React from 'react';

const LANGUAGES = ['English', 'Portuguese', 'Spanish', 'French', 'German'];

export function LanguageSelect({ value, onChange }) {
  return (
    <select
      className="border rounded px-2 py-1 text-sm"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="" disabled>
        Select a language
      </option>
      {LANGUAGES.map((language) => (
        <option key={language} value={language}>
          {language}
        </option>
      ))}
    </select>
  );
}
