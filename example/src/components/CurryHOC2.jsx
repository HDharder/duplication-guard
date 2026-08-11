const withTracking = (Component) => (props) => {
  const timestamp = new Date().toISOString();
  console.log('rendering', props, timestamp);
  return <Component {...props} />;
};

export default withTracking;
