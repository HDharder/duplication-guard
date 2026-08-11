const AvatarNoBraces = ({ name, src }) => (
  <div className="avatar">
    <img src={src} alt={name} />
    <span>{name}</span>
  </div>
);

export default AvatarNoBraces;
