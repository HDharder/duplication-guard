// This file MUST be scanned — src/sub/* would exclude it, but the
// !src/sub/keepme.jsx negation rule in .gitignore re-includes it.
const KeepMe = () => {
  return <p>this file must be scanned despite the blanket rule</p>;
};
export default KeepMe;
