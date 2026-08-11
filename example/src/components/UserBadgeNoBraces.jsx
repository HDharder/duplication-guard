const UserBadgeNoBraces = ({ label, image }) => (
  <div className="avatar">
    <img src={image} alt={label} />
    <span>{label}</span>
  </div>
);

export default UserBadgeNoBraces;
