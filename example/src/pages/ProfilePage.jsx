import React, { useState } from 'react';
import { LanguageSelect } from '../components/LanguageSelect';

export function ProfilePage() {
  const [language, setLanguage] = useState('');

  function handleSave() {
    try {
      // pretend to save
    } catch (e) {
      alert('Something went wrong. Please try again later.');
    }
  }

  return (
    <div>
      <h1>Profile settings</h1>
      <LanguageSelect value={language} onChange={setLanguage} />
      <button onClick={handleSave}>Save</button>
    </div>
  );
}
