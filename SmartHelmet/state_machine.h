#ifndef STATE_MACHINE_H
#define STATE_MACHINE_H

void initStateMachine();
void updateStateMachine();

// Called when the phone or server publishes ACCIDENT_PENDING for this helmet
void onExternalAccidentPending();

#endif
