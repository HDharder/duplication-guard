export function calculateSum(products) {
  const sum = products.reduce((acc, i) => acc + i.price, 0);
  const tax = sum * 0.1;
  const discount = sum > 100 ? sum * 0.05 : 0;
  return sum + tax - discount;
}
