const DynamicClass1 = ({ active }) => {
  return <div className={`border rounded ${active ? 'bg-blue' : 'bg-gray'}`}>X</div>;
};

export default DynamicClass1;
