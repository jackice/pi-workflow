package calc

import "testing"

func TestAddPositive(t *testing.T) {
	if got := Add(2, 3); got != 5 {
		t.Fatalf("add-positive: expected 5, got %d", got)
	}
}
