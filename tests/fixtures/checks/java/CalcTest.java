public final class CalcTest {
    public static void main(String[] args) {
        if (Calc.add(2, 3) != 5) {
            throw new AssertionError("add-positive: expected 5, got " + Calc.add(2, 3));
        }
        System.out.println("{\"case\":\"add-positive\",\"status\":\"pass\"}");
    }
}
