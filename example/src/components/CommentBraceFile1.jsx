const FirstFunc1 = ({ data }) => {
  // nota: formato antigo tipo { legado: true
  const parsed = JSON.parse(data);
  return <div>{parsed.value}</div>;
};

const SecondFunc1 = ({ label }) => {
  return (
    <div>
      <span>{label}</span>
      <p>rotulo secundario</p>
    </div>
  );
};

export default FirstFunc1;
