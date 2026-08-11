const DynamicClass2 = ({ active }) => {
  return <div className={`border rounded ${active ? 'bg-blue' : 'bg-gray'}`}>X</div>;
};

export default DynamicClass2;
