const identity2 = <T,>(value: T): T => {
  console.log('identity called');
  const result = value;
  return result;
};

export default identity2;
